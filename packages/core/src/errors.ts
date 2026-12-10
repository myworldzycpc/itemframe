/**
 * Error plumbing shared by every ItemFrame package.
 *
 * ItemFrame is used in two very different settings: a build-time CLI where
 * throwing is fine, and a browser where a single broken model must not take the
 * whole page down. Every recoverable failure therefore carries a stable machine
 * readable {@link ItemFrameErrorCode} so hosts can classify and report it, and
 * the modules that can continue do so by returning `null` / pushing to a
 * diagnostic sink instead of throwing.
 */

/** Stable, namespaced error codes. Treat these as public API. */
export type ItemFrameErrorCode =
  // pack / asset layer
  | 'pack/not-found'
  | 'pack/duplicate'
  | 'pack/invalid-manifest'
  | 'pack/unsupported-schema'
  | 'pack/invalid-json'
  | 'pack/invalid-zip'
  | 'pack/network-error'
  | 'pack/read-error'
  // model layer
  | 'model/not-found'
  | 'model/invalid'
  | 'model/parent-cycle'
  | 'model/missing-texture'
  | 'model/unsupported'
  // render layer
  | 'render/no-surface'
  | 'render/unsupported-context'
  | 'render/texture-error'
  | 'render/font-error'
  // inventory layer
  | 'inventory/unknown-slot'
  | 'inventory/read-only-slot'
  | 'inventory/invalid-stack'
  | 'inventory/container-full'
  // recipe layer
  | 'recipe/invalid'
  | 'recipe/unsupported-type'
  | 'recipe/no-match'
  | 'recipe/cycle'
  | 'recipe/planner-unresolved'
  // generic
  | 'core/invalid-argument'
  | 'core/not-implemented'
  | 'core/aborted';

/** Optional structured payload attached to an {@link ItemFrameError}. */
export interface ItemFrameErrorDetails {
  /** Resource that failed to load, e.g. `minecraft:item/diamond_sword`. */
  readonly resource?: string;
  /** Where the resource was looked up (pack name, URL, file path). */
  readonly source?: string;
  /** Free-form context; must stay JSON-serialisable. */
  readonly [key: string]: unknown;
}

/**
 * The single error class used across the library.
 *
 * `code` is stable, `message` is for humans and may change; never branch on
 * message text. `details` is JSON friendly so it can be logged or serialised.
 */
export class ItemFrameError extends Error {
  readonly code: ItemFrameErrorCode;
  readonly details: ItemFrameErrorDetails;

  constructor(
    code: ItemFrameErrorCode,
    message: string,
    details: ItemFrameErrorDetails = {},
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ItemFrameError';
    this.code = code;
    this.details = details;
  }

  /** Convenience for logging: `[code] message — details`. */
  describe(): string {
    const resource = this.details.resource;
    const suffix = resource ? ` (${resource})` : '';
    return `[${this.code}] ${this.message}${suffix}`;
  }

  toJSON(): {
    name: string;
    code: ItemFrameErrorCode;
    message: string;
    details: ItemFrameErrorDetails;
  } {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}

/** Type guard that also accepts errors from other realms. */
export function isItemFrameError(value: unknown): value is ItemFrameError {
  return value instanceof ItemFrameError;
}

/**
 * Normalise anything thrown into an {@link ItemFrameError}.
 *
 * Non-`ItemFrameError` values are wrapped with `fallbackCode` so that callers
 * always receive the same shape.
 */
export function toItemFrameError(
  value: unknown,
  fallbackCode: ItemFrameErrorCode = 'core/invalid-argument',
  message?: string,
): ItemFrameError {
  if (isItemFrameError(value)) return value;
  if (value instanceof Error) {
    return new ItemFrameError(
      fallbackCode,
      message ?? value.message,
      {},
      { cause: value },
    );
  }
  return new ItemFrameError(fallbackCode, message ?? String(value), {}, { cause: value });
}

/** Thrown by callers that only care about a single failure mode. */
export function invariant(
  condition: unknown,
  code: ItemFrameErrorCode,
  message: string,
  details?: ItemFrameErrorDetails,
): asserts condition {
  if (!condition) throw new ItemFrameError(code, message, details);
}
