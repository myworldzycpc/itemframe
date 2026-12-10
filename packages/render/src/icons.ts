/**
 * Icon elements: an `ItemStack` in, a crisp DOM element out.
 *
 * Three concerns are deliberately centralised here, because a page with two
 * hundred slots exposes every mistake:
 *
 * 1. **One rAF loop.** A module-level scheduler reference-counts subscribers, so
 *    N animated icons cost one `requestAnimationFrame` callback, and disposing
 *    the last icon cancels the loop.
 * 2. **Async texture arrival.** Baking a model and decoding its textures is
 *    async. Every paint carries a token; if the stack changed while a decode was
 *    in flight the stale result is dropped instead of painting the wrong icon.
 * 3. **Zero DOM at import.** Node imports this module through the package root in
 *    tests and CLIs; `document`, `window`, `ResizeObserver`, `matchMedia` and
 *    `requestAnimationFrame` are all touched only from methods that a DOM-using
 *    caller triggers.
 *
 * The renderer composes with `@itemframe/model` through a structural resolver:
 *
 * ```ts
 * const resolver = new ModelResolver({ reader });
 * const renderer = new ItemRenderer({ textures: reader, models: resolver });
 * ```
 *
 * `ModelResolver` satisfies {@link IconModelResolver} without this package ever
 * importing `@itemframe/assets`.
 */

import { ItemFrameError, type Disposable, type ItemStack } from '@itemframe/core';
import {
  resolveDisplay,
  resolveTint,
  type DisplayContext,
  type ModelIR,
  type ResolvedDisplay,
  type TintSource,
} from '@itemframe/model';
import { drawListTextureIds, projectQuads, type DrawList, type Viewport } from './pipeline.ts';
import { renderToSurface } from './backends/canvas.ts';
import { buildCss3dScene, clearCss3dCaches, type Css3dScene } from './backends/css3d.ts';
import { Canvas2DSurface } from './surface/canvas.ts';
import type { PixelSurface } from './surface/types.ts';
import { TextureProvider, type TextureSource } from './texture.ts';
import { ensureIconStyles, getStylePrefix } from './css.ts';
import { devicePixelRatio, now } from './util.ts';

/** Which render backend an icon uses. */
export type RenderBackend = 'canvas' | 'css3d';

/** Non-fatal problem encountered while rendering an icon. */
export interface RenderDiagnostic {
  readonly code:
    | 'render/no-model-source'
    | 'render/model-missing'
    | 'render/texture-missing'
    | 'render/no-dom';
  readonly message: string;
  readonly resource?: string;
}

/**
 * Structural contract for whatever bakes `ItemStack → ModelIR`.
 *
 * `ModelResolver` from `@itemframe/model` satisfies it. `resolveItem` is
 * optional: when present, its `TintSource` list is used to resolve `tintindex`
 * faces (grass, leaves, dyed leather); without it tinted quads render untinted.
 */
export interface IconModelResolver {
  bakeItem(stack: ItemStack): Promise<ModelIR | null>;
  resolveItem?(
    stack: ItemStack,
  ): Promise<{ readonly tints?: readonly TintSource[] } | null>;
}

/** Options for {@link ItemRenderer}. */
export interface ItemRendererOptions {
  /** Texture bytes source, or an already-configured provider. */
  readonly textures: TextureSource | TextureProvider;
  /** Default backend for icons. Defaults to `'canvas'`. */
  readonly backend?: RenderBackend;
  /** Device pixel ratio override; defaults to `window.devicePixelRatio`. */
  readonly dpr?: number;
  readonly onDiagnostic?: (diagnostic: RenderDiagnostic) => void;
  /** The model resolver; without it icons cannot render a stack. */
  readonly models?: IconModelResolver;
  /**
   * Force reduced motion (freeze animated textures at time 0). Defaults to the
   * `prefers-reduced-motion: reduce` media query when available.
   */
  readonly reducedMotion?: boolean;
  /** Texture cache size hint, forwarded to a provider created here. */
  readonly cacheSize?: number;
}

/** Options for {@link ItemRenderer.createElement}. */
export interface CreateIconOptions {
  /** CSS pixel size of the icon box. Defaults to 16. */
  readonly size?: number;
  /** Display context to project for. Defaults to `'gui'`. */
  readonly context?: DisplayContext;
}

/**
 * A live icon.
 *
 * `el` is a stable wrapper: `setStack`/`setSize`/`setBackend` mutate its
 * contents but never replace the element, so hosts can insert it once.
 */
export interface IconElement extends Disposable {
  readonly el: HTMLElement;
  readonly backend: RenderBackend;
  readonly size: number;
  /** True while animated textures are actually being repainted. */
  readonly animated: boolean;
  setStack(stack: ItemStack | null): void;
  setSize(size: number): void;
  setBackend(backend: RenderBackend): void;
}

// ---------------------------------------------------------------- scheduler

type FrameCallback = (time: number) => void;

const frameSubscribers = new Set<FrameCallback>();
let frameHandle: number | null = null;

function scheduleFrame(): void {
  if (frameHandle !== null || frameSubscribers.size === 0) return;
  if (typeof requestAnimationFrame !== 'function') return;
  frameHandle = requestAnimationFrame(runFrame);
}

function runFrame(time: number): void {
  frameHandle = null;
  // Snapshot: a callback may unsubscribe itself while we iterate.
  for (const callback of [...frameSubscribers]) {
    try {
      callback(time);
    } catch {
      // One broken icon must not kill the shared loop.
    }
  }
  scheduleFrame();
}

/**
 * Subscribe to the shared animation loop.
 *
 * The returned disposable is the reference count: when the last subscriber
 * unsubscribes, the pending frame is cancelled so a page with no animated icons
 * runs no animation callbacks at all.
 */
function subscribeFrames(callback: FrameCallback): Disposable {
  if (typeof requestAnimationFrame !== 'function' || typeof cancelAnimationFrame !== 'function') {
    return { dispose() {} };
  }
  frameSubscribers.add(callback);
  scheduleFrame();
  let disposed = false;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      frameSubscribers.delete(callback);
      if (frameSubscribers.size === 0 && frameHandle !== null) {
        cancelAnimationFrame(frameHandle);
        frameHandle = null;
      }
    },
  };
}

function prefersReducedMotion(): boolean {
  if (typeof matchMedia !== 'function') return false;
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function hasDom(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/** True when an icon can be repainted by the animation loop. */
function animationSupported(): boolean {
  return typeof requestAnimationFrame === 'function';
}

// ---------------------------------------------------------------- icon

/** Internal icon implementation; exposed through {@link IconElement}. */
class IconHandle implements IconElement {
  readonly el: HTMLDivElement;
  readonly context: DisplayContext;

  private readonly renderer: ItemRenderer;
  private stackValue: ItemStack | null;
  private sizeValue: number;
  private backendValue: RenderBackend;

  private ir: ModelIR | null = null;
  private display: ResolvedDisplay | null = null;
  private drawList: DrawList | null = null;
  private tints: (number | null)[] = [];
  private flatTint: number | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private surface: Canvas2DSurface | null = null;
  private scene: Css3dScene | null = null;

  private deviceSize: number;
  private paintToken = 0;
  private disposed = false;
  private animatedValue = false;
  private animationSubscription: Disposable | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastTime = 0;

  constructor(renderer: ItemRenderer, stack: ItemStack | null, options: Required<CreateIconOptions>) {
    this.renderer = renderer;
    this.stackValue = stack;
    this.sizeValue = Math.max(1, Math.round(options.size));
    this.context = options.context;
    this.backendValue = renderer.backend;
    this.deviceSize = this.computeDeviceSize();
    // Set `lastTime` before the first paint so animated textures start somewhere
    // deterministic (0) under reduced motion.
    this.lastTime = renderer.reducedMotion ? 0 : now();

    ensureIconStyles();
    const prefix = getStylePrefix();
    this.el = document.createElement('div');
    this.el.className = `${prefix}icon`;
    this.el.style.width = `${this.sizeValue}px`;
    this.el.style.height = `${this.sizeValue}px`;
    this.el.dataset.backend = this.backendValue;

    this.buildBackend();
    this.observeSize();
    void this.refresh();
  }

  get animated(): boolean {
    return this.animatedValue;
  }

  get backend(): RenderBackend {
    return this.backendValue;
  }

  get size(): number {
    return this.sizeValue;
  }

  setStack(stack: ItemStack | null): void {
    if (this.disposed) return;
    this.stackValue = stack;
    void this.refresh();
  }

  setSize(size: number): void {
    if (this.disposed) return;
    const next = Math.max(1, Math.round(size));
    if (next === this.sizeValue) return;
    this.sizeValue = next;
    this.el.style.width = `${next}px`;
    this.el.style.height = `${next}px`;
    this.deviceSize = this.computeDeviceSize();
    this.rebuildBackend();
    void this.refresh();
  }

  setBackend(backend: RenderBackend): void {
    if (this.disposed || backend === this.backendValue) return;
    this.backendValue = backend;
    this.el.dataset.backend = backend;
    this.rebuildBackend();
    void this.refresh();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.paintToken++;
    this.animationSubscription?.dispose();
    this.animationSubscription = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.destroyBackend();
    this.el.remove();
    this.renderer.untrack(this);
  }

  /** Called by the renderer when the device pixel ratio changes. */
  handlePixelRatioChange(): void {
    if (this.disposed) return;
    const next = this.computeDeviceSize();
    if (next === this.deviceSize) return;
    this.deviceSize = next;
    this.rebuildBackend();
    void this.refresh();
  }

  // -------------------------------------------------------------- internals

  private computeDeviceSize(): number {
    // Round rather than floor: a fractional DPR (1.5) at size 16 would otherwise
    // lose a device pixel and make the icon a hair smaller than its slot.
    return Math.max(1, Math.round(this.sizeValue * this.renderer.dpr));
  }

  private report(code: RenderDiagnostic['code'], message: string, resource?: string): void {
    this.renderer.report({ code, message, ...(resource ? { resource } : {}) });
  }

  private current(token: number): boolean {
    return !this.disposed && token === this.paintToken;
  }

  private buildBackend(): void {
    const prefix = getStylePrefix();
    if (this.backendValue === 'css3d') {
      // The scene itself is built when a draw list and its textures are ready.
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.className = `${prefix}icon-canvas`;
    canvas.width = this.deviceSize;
    canvas.height = this.deviceSize;
    this.el.append(canvas);
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      this.report('render/no-dom', '2D canvas context unavailable');
      return;
    }
    this.surface = new Canvas2DSurface({
      context,
      width: this.deviceSize,
      height: this.deviceSize,
      cacheSize: 32,
    });
  }

  private rebuildBackend(): void {
    this.destroyBackend();
    this.buildBackend();
  }

  private destroyBackend(): void {
    this.scene?.dispose();
    this.scene = null;
    this.surface?.dispose();
    this.surface = null;
    this.canvas?.remove();
    this.canvas = null;
    // A stale draw list would be projected against the old viewport.
    this.drawList = null;
  }

  private observeSize(): void {
    if (typeof ResizeObserver !== 'function') return;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.disposed) return;
      // CSS may resize the icon (zoom, fluid layout); keep the backing store at
      // the device resolution of the *rendered* box, not the requested one.
      const box = this.el.getBoundingClientRect();
      const next = Math.round(box.width * this.renderer.dpr);
      if (next > 0 && next !== this.deviceSize) {
        this.deviceSize = next;
        this.rebuildBackend();
        void this.refresh();
      }
    });
    this.resizeObserver.observe(this.el);
  }

  private async refresh(): Promise<void> {
    const token = ++this.paintToken;
    const stack = this.stackValue;
    if (!stack) {
      this.clearPaint();
      return;
    }
    const models = this.renderer.models;
    if (!models) {
      this.report('render/no-model-source', 'ItemRenderer was created without a model resolver');
      this.clearPaint();
      return;
    }

    try {
      const ir = await models.bakeItem(stack);
      if (!this.current(token)) return;
      this.ir = ir;
      if (!ir) {
        this.report('render/model-missing', `No model for "${stack.id}"`, stack.id);
        this.clearPaint();
        return;
      }
      this.display = resolveDisplay(ir.display);
      const tint = await this.resolveTints(stack);
      if (!this.current(token)) return;
      this.tints = tint.tints;
      this.flatTint = tint.flatTint;

      const drawList = this.project();
      if (!this.current(token)) return;
      if (!drawList) {
        this.clearPaint();
        return;
      }
      this.drawList = drawList;

      const ids = drawListTextureIds(drawList);
      const textures = await Promise.all(ids.map((id) => this.renderer.textures.load(id)));
      if (!this.current(token)) return;
      if (textures.some((texture) => texture === null)) {
        // Render what we have; the surface skips missing quads and reports them.
        this.report('render/texture-missing', `Texture(s) missing for "${stack.id}"`, stack.id);
      }

      this.paint(token);
    } catch (error) {
      if (!this.current(token)) return;
      this.report(
        'render/model-missing',
        `Failed to render "${stack.id}": ${error instanceof Error ? error.message : String(error)}`,
        stack.id,
      );
      this.clearPaint();
    }
  }

  private async resolveTints(
    stack: ItemStack,
  ): Promise<{ tints: (number | null)[]; flatTint: number | null }> {
    const resolver = this.renderer.models;
    if (!resolver?.resolveItem) return { tints: [], flatTint: null };
    const resolution = await resolver.resolveItem(stack);
    const sources = resolution?.tints ?? [];
    const tints = sources.map((source) => resolveTint(source, { stack }));
    // Generated sprites use the first tint source for the whole flat layer,
    // which is how vanilla tints grass/leaf item sprites.
    return { tints, flatTint: tints.length > 0 ? tints[0] : null };
  }

  private project(): DrawList | null {
    if (!this.ir || !this.display) return null;
    const viewport: Viewport = { width: this.deviceSize, height: this.deviceSize };
    return projectQuads(this.ir, {
      display: this.display,
      context: this.context,
      viewport,
      tints: this.tints,
      flatTint: this.flatTint,
    });
  }

  private paint(token: number): void {
    const drawList = this.drawList;
    if (!drawList) return;
    const time = this.renderer.reducedMotion ? 0 : this.lastTime;
    this.lastTime = Math.max(this.lastTime, now());

    if (this.backendValue === 'css3d') {
      this.scene?.dispose();
      this.scene = buildCss3dScene(drawList, {
        textures: (id) => this.renderer.textures.peek(id),
        size: this.sizeValue,
        time,
        onMissingTexture: (id) => this.report('render/texture-missing', `Texture "${id}" is not loaded`, id),
      });
      this.el.append(this.scene.root);
      this.updateAnimation(drawList);
      return;
    }

    if (!this.surface) return;
    renderToSurface(
      this.surface,
      drawList,
      (id) => this.renderer.textures.peek(id),
      time,
      {
        onMissingTexture: (id) => {
          if (this.current(token)) {
            this.report('render/texture-missing', `Texture "${id}" is not loaded`, id);
          }
        },
      },
    );
    this.updateAnimation(drawList);
  }

  /** Repaint with the current draw list; used by the shared animation loop. */
  private repaintAnimated(time: number): void {
    if (this.disposed || !this.drawList) return;
    this.lastTime = time;
    if (this.backendValue === 'css3d') {
      this.scene?.setTime(time);
      return;
    }
    if (!this.surface) return;
    renderToSurface(this.surface, this.drawList, (id) => this.renderer.textures.peek(id), time, {
      onMissingTexture: () => {},
    });
  }

  private updateAnimation(drawList: DrawList): void {
    const animated = drawList.entries.some((entry) => {
      const texture = this.renderer.textures.peek(entry.texture.id);
      return texture?.animated === true;
    });
    const shouldAnimate = animated && !this.renderer.reducedMotion && animationSupported();
    this.animatedValue = shouldAnimate;
    if (shouldAnimate) {
      if (!this.animationSubscription) {
        this.animationSubscription = subscribeFrames((time) => this.repaintAnimated(time));
      }
    } else if (this.animationSubscription) {
      this.animationSubscription.dispose();
      this.animationSubscription = null;
    }
  }

  private clearPaint(): void {
    this.ir = null;
    this.display = null;
    this.drawList = null;
    this.animatedValue = false;
    this.animationSubscription?.dispose();
    this.animationSubscription = null;
    if (this.surface) this.surface.clear();
    this.scene?.dispose();
    this.scene = null;
  }
}

// ---------------------------------------------------------------- renderer

/**
 * Creates and manages icon elements that share one texture cache and one
 * animation loop.
 *
 * Dispose the renderer when done: it disposes every icon it created, removes its
 * window listener, clears backend caches and — if it created the texture
 * provider — releases decoded textures and object URLs.
 */
export class ItemRenderer implements Disposable {
  /** Shared texture provider. */
  readonly textures: TextureProvider;
  /** Default backend for new icons. */
  readonly backend: RenderBackend;
  /** Model resolver, if one was supplied. */
  readonly models: IconModelResolver | undefined;
  /** True when animated textures are frozen. */
  readonly reducedMotion: boolean;

  private readonly onDiagnostic: (diagnostic: RenderDiagnostic) => void;
  private readonly ownsProvider: boolean;
  private readonly icons = new Set<IconHandle>();
  private readonly windowResize: (() => void) | null;
  private readonly explicitDpr: boolean;
  private currentDpr: number;
  private disposed = false;

  constructor(options: ItemRendererOptions) {
    this.onDiagnostic = options.onDiagnostic ?? (() => {});
    const candidate = options.textures as TextureProvider;
    const isProvider = typeof candidate.load === 'function' && typeof candidate.peek === 'function';
    if (isProvider) {
      this.textures = candidate;
      this.ownsProvider = false;
    } else {
      this.textures = new TextureProvider(options.textures as TextureSource, {
        cacheSize: options.cacheSize,
        onDiagnostic: (diagnostic) =>
          this.onDiagnostic({
            code: 'render/texture-missing',
            message: diagnostic.message,
            resource: diagnostic.resource,
          }),
      });
      this.ownsProvider = true;
    }
    this.backend = options.backend ?? 'canvas';
    this.models = options.models;
    this.reducedMotion = options.reducedMotion ?? prefersReducedMotion();
    this.explicitDpr = typeof options.dpr === 'number' && options.dpr > 0;
    this.currentDpr = this.explicitDpr ? (options.dpr as number) : devicePixelRatio();
    this.windowResize =
      typeof window !== 'undefined' && typeof window.addEventListener === 'function'
        ? () => this.handleWindowResize()
        : null;
    if (this.windowResize) window.addEventListener('resize', this.windowResize);
  }

  /** Current device pixel ratio used by icons. */
  get dpr(): number {
    return this.currentDpr;
  }

  /** Number of live icons. */
  get iconCount(): number {
    return this.icons.size;
  }

  /** True once {@link dispose} ran. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Create an icon for `stack` (which may be `null` for an empty slot). */
  createElement(stack: ItemStack | null = null, options: CreateIconOptions = {}): IconElement {
    if (this.disposed) {
      throw new ItemFrameError('render/no-surface', 'ItemRenderer is disposed');
    }
    if (!hasDom()) {
      throw new ItemFrameError('render/no-surface', 'ItemRenderer.createElement needs a DOM; use renderTo in Node');
    }
    const icon = new IconHandle(this, stack, {
      size: options.size ?? 16,
      context: options.context ?? 'gui',
    });
    this.icons.add(icon);
    return icon;
  }

  /**
   * Render one stack straight onto a `PixelSurface` — the DOM-free path used by
   * the CLI and by tests. Returns `false` when there is no model or a texture is
   * missing.
   */
  async renderTo(
    surface: PixelSurface,
    stack: ItemStack,
    options: { readonly context?: DisplayContext; readonly time?: number } = {},
  ): Promise<boolean> {
    const models = this.models;
    if (!models) {
      this.report({
        code: 'render/no-model-source',
        message: 'ItemRenderer.renderTo needs a model resolver',
      });
      return false;
    }
    const ir = await models.bakeItem(stack);
    if (!ir) {
      this.report({ code: 'render/model-missing', message: `No model for "${stack.id}"`, resource: stack.id });
      return false;
    }
    const display = resolveDisplay(ir.display);
    let tints: (number | null)[] = [];
    if (models.resolveItem) {
      const resolution = await models.resolveItem(stack);
      tints = (resolution?.tints ?? []).map((source) => resolveTint(source, { stack }));
    }
    const drawList = projectQuads(ir, {
      display,
      context: options.context ?? 'gui',
      viewport: { width: surface.width, height: surface.height },
      tints,
      flatTint: tints.length > 0 ? tints[0] : null,
    });
    const ids = drawListTextureIds(drawList);
    const textures = await Promise.all(ids.map((id) => this.textures.load(id)));
    if (textures.some((texture) => texture === null)) return false;
    renderToSurface(surface, drawList, (id) => this.textures.peek(id), options.time ?? 0);
    return true;
  }

  /** Forward a diagnostic to the host sink. */
  report(diagnostic: RenderDiagnostic): void {
    this.onDiagnostic(diagnostic);
  }

  /** Stop tracking an icon that was disposed by its owner. */
  untrack(icon: IconHandle): void {
    this.icons.delete(icon);
  }

  /** Dispose every icon, listeners and caches. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const icon of [...this.icons]) icon.dispose();
    this.icons.clear();
    if (this.windowResize) window.removeEventListener('resize', this.windowResize);
    if (this.ownsProvider) this.textures.dispose();
    clearCss3dCaches();
  }

  private handleWindowResize(): void {
    if (this.disposed || this.explicitDpr) return;
    const next = devicePixelRatio();
    if (next === this.currentDpr) return;
    this.currentDpr = next;
    for (const icon of [...this.icons]) icon.handlePixelRatioChange();
  }
}
