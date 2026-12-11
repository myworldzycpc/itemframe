/**
 * The held-item layer.
 *
 * There must be exactly one: the cursor is a single stack for the whole scene, so a
 * second layer is a duplicate. The old per-inventory implementation created one per
 * binding, which is how opening a furnace overlay and then picking something up
 * produced two `.if-held-layer` elements.
 *
 * This manager owns the element per document and mirrors whichever {@link Cursor}
 * is active. Bindings attach their cursor, move the layer with the pointer and set
 * the scale of the GUI they belong to.
 */

import type { Cursor } from '@itemframe/inventory';
import type { ItemStack } from '@itemframe/core';
import { cls, h } from './dom.ts';
import type { IconFactory, IconHandle } from './types.ts';

/** One binding's claim on the shared layer. */
interface Attachment {
  readonly factory: IconFactory | undefined;
  readonly subscription: { dispose(): void };
  count: number;
}

/** The single held-item layer for a document. */
export class CursorLayer {
  private static readonly byDocument = new WeakMap<Document, CursorLayer>();

  private readonly doc: Document;
  private readonly el: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly attachments = new Map<Cursor, Attachment>();
  private active: Cursor | null = null;
  private icon: IconHandle | null = null;
  private scale = 1;
  private pointer: { x: number; y: number } | null = null;
  private disposed = false;

  private constructor(doc: Document) {
    this.doc = doc;
    this.el = h('div', {
      className: `${cls('root')} ${cls('held-layer')}`,
      dataset: { visible: 'false' },
    });
    this.countEl = h('div', { className: cls('held-count'), style: { display: 'none' } });
    // The count is a permanent child: a layer without a renderer still reports the
    // carried amount, and callers do not have to care which paint created it.
    this.el.append(this.countEl);
    doc.body.append(this.el);
  }

  /** Shared instance for a document. */
  static for(doc: Document): CursorLayer {
    const existing = CursorLayer.byDocument.get(doc);
    if (existing) return existing;
    const created = new CursorLayer(doc);
    CursorLayer.byDocument.set(doc, created);
    return created;
  }

  /**
   * Mirror `cursor` on the layer.
   *
   * Ref-counted: several bindings may share one cursor (a screen and its overlay),
   * and the layer must not be torn down while any of them is alive.
   */
  attach(cursor: Cursor, factory: IconFactory | undefined): { dispose(): void } {
    const existing = this.attachments.get(cursor);
    if (existing) {
      existing.count += 1;
    } else {
      this.attachments.set(cursor, {
        factory,
        subscription: cursor.events.on('change', () => {
          if (this.active === cursor) this.paint(cursor.stack);
        }),
        count: 1,
      });
    }
    this.active = cursor;
    this.paint(cursor.stack);
    return {
      dispose: () => {
        const attachment = this.attachments.get(cursor);
        if (!attachment) return;
        attachment.count -= 1;
        if (attachment.count > 0) return;
        attachment.subscription.dispose();
        this.attachments.delete(cursor);
        if (this.active === cursor) {
          this.active = null;
          this.paint(null);
        }
      },
    };
  }

  /** Move the layer with the pointer, in viewport pixels. */
  move(x: number, y: number): void {
    this.pointer = { x, y };
    this.position();
  }

  /** Match the layer to the GUI scale the cursor belongs to. */
  setScale(scale: number): void {
    const next = Number.isFinite(scale) && scale > 0 ? scale : 1;
    if (next === this.scale) return;
    this.scale = next;
    this.position();
  }

  /** Current scale, so a binding can avoid redundant calls. */
  get currentScale(): number {
    return this.scale;
  }

  /** True while something is carried. */
  get visible(): boolean {
    return this.el.dataset.visible === 'true';
  }

  /** Remove the layer; the next `for()` call builds a fresh one. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const attachment of this.attachments.values()) attachment.subscription.dispose();
    this.attachments.clear();
    this.icon?.dispose();
    this.icon = null;
    this.el.remove();
    CursorLayer.byDocument.delete(this.doc);
  }

  // ------------------------------------------------------------- internals

  private paint(stack: ItemStack | null): void {
    if (this.disposed) return;
    if (!stack) {
      this.icon?.dispose();
      this.icon = null;
      this.el.dataset.visible = 'false';
      this.countEl.style.display = 'none';
      return;
    }
    // The count is independent of the renderer: a host without icons still shows
    // how much is carried.
    const label = stack.count > 1 ? String(stack.count) : '';
    this.countEl.textContent = label;
    this.countEl.style.display = label ? '' : 'none';

    const attachment = this.active ? this.attachments.get(this.active) : undefined;
    const factory = attachment?.factory;
    if (!this.icon && factory) {
      this.icon = factory(stack, { size: 16, className: cls('slot-icon') });
      this.el.prepend(this.icon.el);
    } else if (this.icon) {
      this.icon.setStack(stack);
    }
    this.el.dataset.visible = 'true';
    this.position();
  }

  private position(): void {
    if (this.el.dataset.visible === 'false' || !this.pointer) return;
    const scale = this.scale;
    this.el.style.setProperty('--if-held-x', `${this.pointer.x - 8 * scale}px`);
    this.el.style.setProperty('--if-held-y', `${this.pointer.y - 8 * scale}px`);
    this.el.style.setProperty('--if-held-scale', String(scale));
  }
}
