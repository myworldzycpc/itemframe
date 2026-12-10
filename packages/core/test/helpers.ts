/**
 * Test helpers.
 *
 * Exported from a `.ts` module (not a test file) so multiple suites can share
 * them without the runner treating the helper as a suite.
 */

import { Locale, type LocaleData } from '../src/locale.ts';

/** Build a {@link Locale} from a flat `key -> value` map in the `minecraft` namespace. */
export function localeFrom(data: LocaleData, locale = 'en_us'): Locale {
  const instance = new Locale({ locale, fallback: 'en_us' });
  instance.add('minecraft', locale, data);
  return instance;
}

export {
  DisposableStore,
  Emitter,
  LayeredRegistry,
  Registry,
  appendLegacy,
  mergeRuns,
  plainText,
  resolveText,
  styleToCss,
  toDisposable,
  type TextRun,
} from '../src/index.ts';
