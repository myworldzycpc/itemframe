/**
 * Instruction scenes.
 *
 * "Instruction" is an in-game tutorial overlay: a small window that steps
 * through an animated explanation of what a machine does, one scene at a time.
 * Items inside a GUI have no equivalent, and the original randommech site
 * reimplemented a simplified version for exactly this reason — a wiki wants to
 * explain a contraption, not just show its recipe.
 *
 * ItemFrame's version is data-driven and deliberately renderer-agnostic: a scene
 * is a list of steps, each with text and an optional set of item "actors". The
 * host supplies icons, so the same scene works with Canvas, CSS 3D or a static
 * screenshot pipeline.
 */

import { Emitter } from '@itemframe/core';
import type { ItemStack, TextComponent } from '@itemframe/core';
import type { Disposable } from '@itemframe/core';
import { cls, h, prefersReducedMotion } from './dom.ts';
import { textElement } from './text.ts';
import { Modal, createButton } from './widgets.ts';
import type { IconHandle, UiEnvironment } from './types.ts';

/** One step of a scene. */
export interface InstructionStep {
  /** Instruction text, e.g. "Place the cogwheel on the shaft". */
  readonly text: TextComponent;
  /** Items shown in the scene area; order is preserved. */
  readonly items?: readonly ItemStack[];
  /** Auto-advance delay in ticks (50 ms). Omit for manual advance only. */
  readonly duration?: number;
}

/** A instruction scene: a title plus ordered steps. */
export interface InstructionScene {
  /** `namespace:path`, e.g. `create:cogwheel`. */
  readonly id: string;
  readonly title: TextComponent;
  readonly steps: readonly InstructionStep[];
  /** Optional tag line under the title, e.g. "Create · Rotational Force". */
  readonly subtitle?: TextComponent;
}

/**
 * Instruction lifecycle events.
 *
 * A host wires these to navigation: finishing a instruction can open the station
 * screen, interrupting one should not. Emitting the distinction instead of a
 * single "closed" event keeps that decision in the page, where it belongs.
 */
export type InstructionEventMap = {
  /** The scene was opened. */
  readonly start: { readonly sceneId: string; readonly stepCount: number };
  /** A step became visible. */
  readonly step: { readonly sceneId: string; readonly index: number; readonly count: number };
  /** The last step was reached and the player closed the scene. */
  readonly complete: { readonly sceneId: string };
  /** The scene closed before the last step was reached. */
  readonly interrupt: { readonly sceneId: string; readonly index: number };
}

/** Options for {@link InstructionPlayer}. */
export interface InstructionPlayerOptions {
  readonly scene: InstructionScene;
  readonly environment?: UiEnvironment;
  readonly onClose?: () => void;
  /** Start at a specific step. Defaults to 0. */
  readonly startStep?: number;
  /**
   * Scale the dialog, so a instruction opened from a 4x GUI is readable rather than
   * a stamp-sized panel in the middle of the screen.
   */
  readonly scale?: number;
}

/**
 * Steps through a {@link InstructionScene} in a {@link Modal}.
 *
 * Auto-advance uses ticks like the game, and is disabled under
 * `prefers-reduced-motion` so it never becomes an unreadable flicker.
 */
export class InstructionPlayer implements Disposable {
  readonly scene: InstructionScene;
  /** Lifecycle events; see {@link InstructionEventMap}. */
  readonly events = new Emitter<InstructionEventMap>();
  private readonly environment: UiEnvironment;
  private readonly onClose?: () => void;
  private readonly dialogScale: number;
  private modal: Modal | null = null;
  private stepIndex: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private icons: IconHandle[] = [];
  private sceneEl: HTMLElement | null = null;
  private textEl: HTMLElement | null = null;
  private counterEl: HTMLElement | null = null;
  private prevButton: HTMLButtonElement | null = null;
  private nextButton: HTMLButtonElement | null = null;
  /** Steps that have been shown, so completion can be told apart from interruption. */
  private readonly visited = new Set<number>();
  private started = false;

  constructor(options: InstructionPlayerOptions) {
    this.scene = options.scene;
    this.environment = options.environment ?? {};
    this.onClose = options.onClose;
    this.dialogScale = options.scale ?? 1;
    this.stepIndex = Math.max(0, Math.min(options.scene.steps.length - 1, options.startStep ?? 0));
  }

  /** Open the scene in a modal. Safe to call once. */
  open(): void {
    if (this.modal) return;
    const doc = this.environment.document ?? document;

    const body = h('div', { className: cls('instruction') });

    if (this.scene.subtitle) {
      const subtitle = h('div', { className: cls('instruction-step') });
      subtitle.append(
        textElement(this.scene.subtitle, { locale: this.environment.locale, shadow: false, document: doc }),
      );
      body.append(subtitle);
    }

    this.sceneEl = h('div', { className: cls('instruction-scene') });
    this.textEl = h('div', { className: cls('instruction-step') });
    this.counterEl = h('span', { className: cls('pager-label') });

    this.prevButton = createButton({
      label: { text: '<' },
      onClick: () => this.previous(),
      environment: this.environment,
    });
    this.nextButton = createButton({
      label: { text: '>' },
      onClick: () => this.next(),
      environment: this.environment,
    });
    const closeButton = createButton({
      label: { text: 'Done' },
      onClick: () => this.close(),
      environment: this.environment,
    });

    const controls = h('div', { className: cls('instruction-controls') }, [
      this.counterEl,
      this.prevButton,
      this.nextButton,
      closeButton,
    ]);

    body.append(this.sceneEl, this.textEl, controls);

    this.modal = new Modal({
      title: this.scene.title,
      content: body,
      ...(this.dialogScale !== 1 ? { scale: this.dialogScale } : {}),
      environment: this.environment,
      onClose: () => {
        this.modal = null;
        this.clearTimer();
        this.emitClose();
        this.onClose?.();
      },
    });

    this.renderStep();
    this.started = true;
    this.events.emit('start', { sceneId: this.scene.id, stepCount: this.scene.steps.length });
  }

  /** Advance one step, wrapping to the first. */
  next(): void {
    const count = this.scene.steps.length;
    if (count === 0) return;
    this.setStep((this.stepIndex + 1) % count);
  }

  /** Go back one step, wrapping to the last. */
  previous(): void {
    const count = this.scene.steps.length;
    if (count === 0) return;
    this.setStep((this.stepIndex - 1 + count) % count);
  }

  /** Jump to a step. */
  setStep(index: number): void {
    const count = this.scene.steps.length;
    if (count === 0) return;
    this.stepIndex = ((index % count) + count) % count;
    this.renderStep();
  }

  /** Close and release the modal. */
  close(): void {
    this.modal?.close();
  }

  dispose(): void {
    this.clearTimer();
    this.disposeIcons();
    this.modal?.dispose();
    this.modal = null;
  }

  // ------------------------------------------------------------- internals

  private renderStep(): void {
    const step = this.scene.steps[this.stepIndex];
    if (!step || !this.textEl || !this.sceneEl || !this.counterEl) return;
    const doc = this.environment.document ?? document;

    this.textEl.replaceChildren();
    this.textEl.append(
      textElement(step.text, { locale: this.environment.locale, shadow: false, document: doc }),
    );

    this.sceneEl.replaceChildren();
    this.disposeIcons();
    const factory = this.environment.createIcon;
    for (const stack of step.items ?? []) {
      if (!factory) break;
      const icon = factory(stack, { size: 32 });
      this.icons.push(icon);
      this.sceneEl.append(icon.el);
    }

    this.visited.add(this.stepIndex);
    this.events.emit('step', {
      sceneId: this.scene.id,
      index: this.stepIndex,
      count: this.scene.steps.length,
    });
    this.counterEl.textContent = `${this.stepIndex + 1}/${this.scene.steps.length}`;
    if (this.prevButton) this.prevButton.disabled = this.scene.steps.length <= 1;
    if (this.nextButton) this.nextButton.disabled = this.scene.steps.length <= 1;

    this.clearTimer();
    const duration = step.duration;
    if (duration && duration > 0 && !prefersReducedMotion() && this.scene.steps.length > 1) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.next();
      }, duration * 50);
    }
  }

  /**
   * Decide between "finished" and "abandoned" on the way out.
   *
   * Reaching the last step counts as completion even if the player then clicks
   * "Done" on it: a scene whose final step the player never saw was interrupted.
   */
  private emitClose(): void {
    if (!this.started) return;
    this.started = false;
    const last = this.scene.steps.length - 1;
    if (last < 0 || this.visited.has(last)) {
      this.events.emit('complete', { sceneId: this.scene.id });
    } else {
      this.events.emit('interrupt', { sceneId: this.scene.id, index: this.stepIndex });
    }
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private disposeIcons(): void {
    for (const icon of this.icons) icon.dispose();
    this.icons = [];
  }
}

/** Open a instruction scene directly. */
export function instruction(scene: InstructionScene, options: Omit<InstructionPlayerOptions, 'scene'> = {}): InstructionPlayer {
  const player = new InstructionPlayer({ scene, ...options });
  player.open();
  return player;
}

/**
 * Build a scene from a recipe-like description.
 * Presets use this to derive a instruction from a recipe without hand-writing steps.
 */
export function createInstructionScene(options: {
  id: string;
  title: TextComponent;
  subtitle?: TextComponent;
  inputs: readonly ItemStack[];
  output: ItemStack;
  station?: ItemStack;
  extraSteps?: readonly InstructionStep[];
}): InstructionScene {
  const steps: InstructionStep[] = [
    {
      text: { translate: 'itemframe.instruction.collect', fallback: 'Collect the ingredients.', with: [] },
      items: options.inputs,
    },
  ];
  if (options.station) {
    steps.push({
      text: { translate: 'itemframe.instruction.craft', fallback: 'Use them at the workstation.', with: [] },
      items: [options.station, ...options.inputs],
    });
  }
  steps.push({
    text: { translate: 'itemframe.instruction.result', fallback: 'This is the result.', with: [] },
    items: [options.output],
  });
  if (options.extraSteps) steps.push(...options.extraSteps);
  return { id: options.id, title: options.title, subtitle: options.subtitle, steps };
}
