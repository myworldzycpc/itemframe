/**
 * JSON reading shared by every pack source and by the pack reader.
 *
 * Two distinct failures hide behind "the JSON is bad": bytes that are not UTF-8
 * (an I/O-level problem, `pack/read-error`) and bytes that decode but do not
 * parse (a content problem, `pack/invalid-json`). Keeping them separate lets a
 * renderer show "broken model" without blaming the network, and both errors
 * carry the pack path in `details.resource`.
 */

import { ItemFrameError } from '@itemframe/core';

// A single decoder is safe to reuse: `decode` is stateless without `stream`.
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Decode UTF-8 bytes, rethrowing as `pack/read-error` with the pack path.
 *
 * `fatal` is on because a pack is byte-defined data: silently substituting
 * U+FFFD inside a JSON string produces a file that parses into wrong content
 * instead of failing where the problem is.
 */
export function decodeText(bytes: Uint8Array, path: string, source?: string): string {
  try {
    return UTF8.decode(bytes);
  } catch (cause) {
    throw new ItemFrameError(
      'pack/read-error',
      `Invalid UTF-8 in "${path}"`,
      { resource: path, source },
      { cause },
    );
  }
}

/**
 * Parse JSON, rethrowing as `pack/invalid-json` with the pack path.
 *
 * The parser's position message is folded into the message because it is the
 * only reliable pointer we get for a syntax error; it is *not* stable API.
 */
export function parseJson<T = unknown>(text: string, path: string, source?: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    const detail = cause instanceof Error ? `: ${cause.message}` : '';
    throw new ItemFrameError(
      'pack/invalid-json',
      `Invalid JSON in "${path}"${detail}`,
      { resource: path, source },
      { cause },
    );
  }
}
