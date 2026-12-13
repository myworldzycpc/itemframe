/**
 * Texture loading, decoding and `.png.mcmeta` animation.
 *
 * The provider talks to a *structural* source:
 *
 * ```ts
 * interface TextureSource {
 *   texture(id: string): Promise<Uint8Array | null>;
 *   textureMeta(id: string): Promise<unknown | null>;
 * }
 * ```
 *
 * `PackReader` from `@itemframe/assets` satisfies it, but this package imports
 * nothing from `assets` — the render layer only ever needs bytes and metadata,
 * and keeping the dependency boundary that narrow is what lets the same provider
 * run over an HTTP fetch, a zip, a directory or a memory map.
 *
 * Animation uses vanilla semantics: the sheet is a vertical strip of square
 * frames, frame durations are counted in game ticks (50 ms), and
 * `animation.interpolate` asks for a linear blend between neighbouring frames.
 */

import { TICK_MS } from '@itemframe/core';
import { decodePng } from './image/png.ts';
import type { SurfaceImage } from './surface/types.ts';
import { LruCache } from './util.ts';

/**
 * Texture ids whose asset moved between versions.
 *
 * 1.21.4 moved the banner cloth sheet from `entity/banner_base` to
 * `entity/banner/banner_base`; the aliasing code always names the modern path, and a
 * pack built for an older version only ships the flat one. Retrying the legacy id
 * keeps both packs working without asking the caller which version it has.
 */
const TEXTURE_FALLBACKS: Readonly<Record<string, string>> = Object.freeze({
  'entity/banner/banner_base': 'entity/banner_base',
});

/** Anything that can hand out texture bytes and `.png.mcmeta` JSON by id. */
export interface TextureSource {
  /** PNG bytes for `namespace:path`, or `null` when the texture does not exist. */
  texture(id: string): Promise<Uint8Array | null>;
  /** Parsed `<texture>.png.mcmeta`, or `null` when there is none. */
  textureMeta(id: string): Promise<unknown | null>;
}

/** One animation frame: which strip to show and for how many game ticks. */
export interface TextureFrame {
  /** Vertical frame index inside the sheet. */
  readonly index: number;
  /** Duration in game ticks (>= 1). */
  readonly time: number;
}

/** A decoded, frame-aware texture, ready for a backend to draw. */
export interface RenderableTexture {
  /** Resource id, e.g. `minecraft:block/stone`. */
  readonly id: string;
  /** Full animation sheet (or the single static frame). */
  readonly image: SurfaceImage;
  /** Object URL for the sheet, when the host can create one (CSS backend). */
  readonly url: string | null;
  readonly frameWidth: number;
  readonly frameHeight: number;
  /** Number of vertical frames in the sheet. */
  readonly frameCount: number;
  readonly frames: readonly TextureFrame[];
  readonly animated: boolean;
  readonly interpolate: boolean;
}

/** A texture held by {@link TextureProvider}. */
export interface DecodedTexture extends RenderableTexture {
  /** Cache key (`id`); kept for surface sprite-cache keys. */
  readonly key: string;
  /** Raw PNG bytes, retained for tinting/caching decisions. */
  readonly bytes?: Uint8Array;
}

/** Decode PNG bytes to RGBA; injected for tests or exotic image formats. */
export type TextureDecoder = (bytes: Uint8Array) => Promise<{
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}>;

/** Non-fatal problems the provider can hit while loading. */
export interface TextureDiagnostic {
  readonly code: 'texture/not-found' | 'texture/read-error' | 'texture/decode-error' | 'texture/meta-error';
  readonly message: string;
  readonly resource: string;
}

/** Options for {@link TextureProvider}. */
export interface TextureProviderOptions {
  /** Override the decoder (defaults to the built-in PNG decoder). */
  readonly decode?: TextureDecoder;
  /** LRU size in textures. Defaults to 256. */
  readonly cacheSize?: number;
  /** Create an `ImageBitmap` alongside the RGBA data when the platform can. */
  readonly createNative?: boolean;
  /** Create an object URL for the PNG sheet when the platform can. */
  readonly createObjectUrl?: boolean;
  readonly onDiagnostic?: (diagnostic: TextureDiagnostic) => void;
}

/** Parsed `animation` block. */
export interface AnimationMeta {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly frameCount: number;
  readonly frametime: number;
  readonly frames: readonly TextureFrame[];
  readonly interpolate: boolean;
}

/** Static single-frame texture description. */
function staticFrames(frameCount: number): TextureFrame[] {
  const frames: TextureFrame[] = [];
  for (let i = 0; i < frameCount; i++) frames.push({ index: i, time: 1 });
  return frames;
}

/**
 * Parse a `.png.mcmeta` animation block.
 *
 * Returns `null` when the metadata declares no animation (or points at a sheet
 * with no frame strip). Every field is clamped to something renderable: a pack
 * with `"frametime": 0` must not divide by zero, and a frame index beyond the
 * strip must not sample outside the image.
 */
export function parseAnimationMeta(
  meta: unknown,
  imageWidth: number,
  imageHeight: number,
): AnimationMeta | null {
  if (!meta || typeof meta !== 'object') return null;
  const record = meta as Record<string, unknown>;
  const raw = record.animation;
  const animation = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!animation) return null;

  const declaredWidth = Number(animation.width);
  const declaredHeight = Number(animation.height);
  const frameWidth =
    Number.isFinite(declaredWidth) && declaredWidth > 0 ? Math.floor(declaredWidth) : imageWidth;
  const frameHeight =
    Number.isFinite(declaredHeight) && declaredHeight > 0 ? Math.floor(declaredHeight) : frameWidth;
  if (frameWidth <= 0 || frameHeight <= 0) return null;

  const frameCount = Math.floor(imageHeight / frameHeight);
  // A strip with a single frame is not an animation, even if a pack declares an
  // `animation` block for it (vanilla treats it as static too).
  if (frameCount <= 1) return null;

  const rawFrametime = Number(animation.frametime);
  const frametime = Number.isFinite(rawFrametime) && rawFrametime > 1 ? Math.floor(rawFrametime) : 1;

  const clampIndex = (value: unknown): number => {
    const index = Math.floor(Number(value));
    if (!Number.isFinite(index)) return 0;
    return Math.min(frameCount - 1, Math.max(0, index));
  };

  const frames: TextureFrame[] = [];
  const declaredFrames = animation.frames;
  if (Array.isArray(declaredFrames) && declaredFrames.length > 0) {
    for (const entry of declaredFrames) {
      if (entry && typeof entry === 'object') {
        const frame = entry as Record<string, unknown>;
        const time = Number(frame.time);
        frames.push({
          index: clampIndex(frame.index),
          time: Number.isFinite(time) && time > 1 ? Math.floor(time) : frametime,
        });
      } else {
        frames.push({ index: clampIndex(entry), time: frametime });
      }
    }
  } else {
    for (let i = 0; i < frameCount; i++) frames.push({ index: i, time: frametime });
  }

  return {
    frameWidth,
    frameHeight,
    frameCount,
    frametime,
    frames,
    interpolate: animation.interpolate === true,
  };
}

/** Total animation loop length in game ticks. */
function totalTicks(frames: readonly TextureFrame[]): number {
  let total = 0;
  for (const frame of frames) total += frame.time;
  return Math.max(1, total);
}

/**
 * The frame strip index visible at `timeMs`.
 *
 * Vanilla quantises animation to game ticks, so this floors to a tick first.
 * That is why an item spinning at 20 fps still shows each frame for a whole
 * tick and not for a fraction of one.
 */
export function frameAt(texture: Pick<RenderableTexture, 'frames' | 'animated'>, timeMs: number): number {
  if (!texture.animated || texture.frames.length === 0) return 0;
  const total = totalTicks(texture.frames);
  const tick = Math.floor(Math.max(0, timeMs) / TICK_MS) % total;
  let remaining = tick;
  for (const frame of texture.frames) {
    if (remaining < frame.time) return frame.index;
    remaining -= frame.time;
  }
  return texture.frames[0].index;
}

/** The interpolation state between two frames. */
export interface FrameBlend {
  /** Strip index of the frame currently displayed. */
  readonly from: number;
  /** Strip index of the frame being faded in. */
  readonly to: number;
  /** Weight of `to`, in `[0, 1)`. */
  readonly weight: number;
}

/**
 * Interpolated frame state at `timeMs`.
 *
 * Only textures declaring `"interpolate": true` blend; every other texture
 * reports `weight: 0` and `from === to`, which keeps backends branch-free in the
 * common case. The fraction is measured inside the *current* frame's duration,
 * matching vanilla's `interpolate` behaviour of gliding from frame N to N+1
 * across N's display window.
 */
export function frameBlendAt(
  texture: Pick<RenderableTexture, 'frames' | 'animated' | 'interpolate'>,
  timeMs: number,
): FrameBlend {
  const current = frameAt(texture, timeMs);
  if (!texture.animated || !texture.interpolate || texture.frames.length < 2) {
    return { from: current, to: current, weight: 0 };
  }
  const total = totalTicks(texture.frames);
  const position = (Math.max(0, timeMs) / TICK_MS) % total;
  let remaining = position;
  for (let i = 0; i < texture.frames.length; i++) {
    const frame = texture.frames[i];
    if (remaining < frame.time) {
      const next = texture.frames[(i + 1) % texture.frames.length];
      const weight = frame.time > 0 ? remaining / frame.time : 0;
      return { from: frame.index, to: next.index, weight: Math.min(1, Math.max(0, weight)) };
    }
    remaining -= frame.time;
  }
  return { from: current, to: current, weight: 0 };
}

/** True when any texture in a list animates. */
export function anyAnimated(textures: readonly (RenderableTexture | null | undefined)[]): boolean {
  return textures.some((texture) => texture?.animated === true);
}

/** Copy bytes into an `ArrayBuffer`-backed view (see `png.ts` for the reason). */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Caching texture provider.
 *
 * All work is idempotent and promise-cached: two icons asking for the same
 * texture at the same time share one decode. Object URLs are revoked on
 * eviction and on {@link dispose}.
 */
export class TextureProvider {
  private readonly source: TextureSource;
  private readonly options: TextureProviderOptions;
  private readonly decode: TextureDecoder;
  private readonly cache: LruCache<string, DecodedTexture>;
  private readonly pending = new Map<string, Promise<DecodedTexture | null>>();
  private readonly objectUrls = new Set<string>();
  private disposed = false;

  constructor(source: TextureSource, options: TextureProviderOptions = {}) {
    this.source = source;
    this.options = options;
    this.decode = options.decode ?? decodePng;
    this.cache = new LruCache(options.cacheSize ?? 256, (key, texture) => {
      this.revoke(texture);
      void key;
    });
  }

  /** Number of decoded textures currently held. */
  get size(): number {
    return this.cache.size;
  }

  /** True once {@link dispose} ran. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Decoded texture if it is already cached; never loads. */
  peek(id: string): DecodedTexture | null {
    return this.cache.get(id) ?? null;
  }

  /** Load and decode a texture. Resolves to `null` for missing/broken textures. */
  load(id: string): Promise<DecodedTexture | null> {
    if (this.disposed) return Promise.resolve(null);
    const cached = this.peek(id);
    if (cached) return Promise.resolve(cached);
    const inflight = this.pending.get(id);
    if (inflight) return inflight;
    const promise = this.loadInner(id)
      .catch((error: unknown) => {
        this.report({
          code: 'texture/decode-error',
          message: `${id}: ${error instanceof Error ? error.message : String(error)}`,
          resource: id,
        });
        return null;
      })
      .finally(() => {
        this.pending.delete(id);
      });
    this.pending.set(id, promise);
    return promise;
  }

  /** Load several textures, preserving order; failures become `null`. */
  async loadAll(ids: Iterable<string>): Promise<(DecodedTexture | null)[]> {
    const unique = [...new Set(ids)];
    const loaded = await Promise.all(unique.map((id) => this.load(id)));
    const byId = new Map<string, DecodedTexture | null>();
    unique.forEach((id, index) => byId.set(id, loaded[index]));
    return [...ids].map((id) => byId.get(id) ?? null);
  }

  /**
   * Drop one texture (and revoke its object URL). Mostly useful in tests and
   * after a pack reload.
   */
  invalidate(id: string): void {
    const cached = this.peek(id);
    if (cached) {
      this.cache.delete(id);
      this.revoke(cached);
    }
  }

  /** Release every cached texture and revoke all object URLs. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of [...this.cache.keys()]) {
      const texture = this.cache.get(id);
      if (texture) this.revoke(texture);
    }
    this.cache.clear();
    this.pending.clear();
    for (const url of this.objectUrls) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    this.objectUrls.clear();
  }

  // --------------------------------------------------------------- internals

  private async loadInner(id: string): Promise<DecodedTexture | null> {
    let bytes: Uint8Array | null = null;
    try {
      bytes = await this.source.texture(id);
    } catch (error) {
      this.report({
        code: 'texture/read-error',
        message: `${id}: ${error instanceof Error ? error.message : String(error)}`,
        resource: id,
      });
      return null;
    }
    if (!bytes || bytes.length === 0) {
      // Retry a moved asset once before reporting it as missing.
      const bare = id.startsWith('minecraft:') ? id.slice('minecraft:'.length) : id;
      const fallbackPath = TEXTURE_FALLBACKS[bare];
      if (fallbackPath !== undefined && fallbackPath !== bare) {
        const fallbackId = id.startsWith('minecraft:') ? `minecraft:${fallbackPath}` : fallbackPath;
        const fallback = await this.loadInner(fallbackId);
        if (fallback) return { ...fallback, id, key: id };
      }
      this.report({ code: 'texture/not-found', message: `Texture "${id}" not found`, resource: id });
      return null;
    }

    let width = 0;
    let height = 0;
    let data: Uint8ClampedArray;
    try {
      const decoded = await this.decode(bytes);
      width = decoded.width;
      height = decoded.height;
      data = decoded.data;
    } catch (error) {
      this.report({
        code: 'texture/decode-error',
        message: `${id}: ${error instanceof Error ? error.message : String(error)}`,
        resource: id,
      });
      return null;
    }
    if (this.disposed) return null;
    if (width <= 0 || height <= 0) {
      this.report({ code: 'texture/decode-error', message: `${id}: decoded to an empty image`, resource: id });
      return null;
    }

    // Animated textures are vertical strips (height = frames * width) and carry a
    // sibling `.png.mcmeta`. Asking for that file on every texture cost one HTTP 404
    // per static texture; the strip shape is the only signal available before the
    // file is read, and a square texture has no animation to describe.
    let meta: unknown = null;
    if (height > width) {
      try {
        meta = await this.source.textureMeta(id);
      } catch (error) {
        this.report({
          code: 'texture/meta-error',
          message: `${id}.mcmeta: ${error instanceof Error ? error.message : String(error)}`,
          resource: id,
        });
      }
    }

    const animation = parseAnimationMeta(meta, width, height);
    // A static texture is one frame of its own size. Deriving the frame height
    // from the *width* only works for square sheets: a 64x32 entity texture would
    // be sampled with a 64px tall frame, so its UVs cover the wrong region (the
    // head models of skeleton/wither skeleton/creeper are exactly such textures).
    const frameWidth = animation?.frameWidth ?? width;
    const frameHeight = animation?.frameHeight ?? height;
    const frameCount = animation?.frameCount ?? 1;
    const frames = animation?.frames ?? staticFrames(frameCount);
    const animated = animation !== null && frames.length > 1;

    let native: CanvasImageSource | undefined;
    if (this.options.createNative !== false && typeof createImageBitmap === 'function') {
      try {
        native = await createImageBitmap(new Blob([toArrayBuffer(bytes)], { type: 'image/png' }));
      } catch {
        // ImageBitmap is an optimisation only; the RGBA data is authoritative.
      }
    }

    const url = this.createUrl(bytes);
    const image: SurfaceImage = {
      key: id,
      width,
      height,
      data,
      ...(native ? { native } : {}),
    };
    const texture: DecodedTexture = {
      id,
      key: id,
      image,
      url,
      bytes,
      frameWidth,
      frameHeight,
      frameCount,
      frames,
      animated,
      interpolate: animation?.interpolate ?? false,
    };
    if (this.disposed) {
      this.revoke(texture);
      return null;
    }
    this.cache.set(id, texture);
    return texture;
  }

  private createUrl(bytes: Uint8Array): string | null {
    const wantsUrl = this.options.createObjectUrl ?? typeof document !== 'undefined';
    if (!wantsUrl || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
    try {
      const url = URL.createObjectURL(new Blob([toArrayBuffer(bytes)], { type: 'image/png' }));
      this.objectUrls.add(url);
      return url;
    } catch {
      return null;
    }
  }

  private revoke(texture: DecodedTexture): void {
    if (texture.url === null) return;
    this.objectUrls.delete(texture.url);
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(texture.url);
    }
  }

  private report(diagnostic: TextureDiagnostic): void {
    this.options.onDiagnostic?.(diagnostic);
  }
}
