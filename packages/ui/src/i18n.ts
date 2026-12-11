/**
 * Tooltip text is translated, not hard-coded.
 *
 * The library ships English and Simplified Chinese fallbacks for the strings it adds
 * on top of the pack's own translations (a recipe-book filter label, the ponder
 * prompt). A key is looked up in the *user's* locale first; only when the pack has no
 * such key do the built-in fallbacks apply, and then the fallback matches the current
 * language — English for everything else, Chinese for `zh_*`.
 *
 * Vanilla-adjacent keys reuse the game's names when one exists (`container.*`,
 * `itemGroup.*`). Keys the game does not define use an `itemframe.*` / `ponder.*`
 * namespace, matching the convention the original site's resource packs use.
 */

import type { Locale, TextComponent } from '@itemframe/core';

/** One translatable library string: a key plus English and Chinese fallbacks. */
export interface UiTextSpec {
  /** Translation key looked up in the pack. */
  readonly key: string;
  /** English fallback (supports `%s` placeholders). */
  readonly en: string;
  /** Simplified Chinese fallback (supports `%s` placeholders). */
  readonly zh: string;
}

/** The strings the library itself adds to a UI. */
export const UI_TEXT = Object.freeze({
  ponderHold: {
    key: 'ponder.ui.hold_to_ponder',
    en: 'Hold [%s] to ponder',
    zh: '按 [%s] 开始思索',
  },
  recipeBookFilterOn: {
    key: 'itemframe.recipe_book.filter_on',
    en: 'Showing craftable recipes only',
    zh: '只显示可合成',
  },
  recipeBookFilterOff: {
    key: 'itemframe.recipe_book.filter_off',
    en: 'Showing every recipe',
    zh: '显示全部配方',
  },
  recipeBookPrevious: {
    key: 'itemframe.recipe_book.previous_page',
    en: 'Previous page',
    zh: '上一页',
  },
  recipeBookNext: {
    key: 'itemframe.recipe_book.next_page',
    en: 'Next page',
    zh: '下一页',
  },
  destroyItem: {
    // Vanilla's own key for the destroy slot (the one the game uses in the
    // creative menu), so a pack translation applies unchanged.
    key: 'inventory.binSlot',
    en: 'Destroy Item',
    zh: '摧毁物品',
  },
} satisfies Record<string, UiTextSpec>);

/**
 * Resolve a library string for the current locale.
 *
 * Returns a `translate` component carrying the English fallback, so a pack that
 * defines the key wins; otherwise `textElement` paints the fallback, which is chosen
 * from the active language here.
 */
export function uiText(locale: Locale | undefined, spec: UiTextSpec, values: readonly string[] = []): TextComponent {
  const chinese = (locale?.locale ?? '').toLowerCase().startsWith('zh');
  const template = chinese ? spec.zh : spec.en;
  return {
    translate: spec.key,
    with: [...values],
    fallback: format(template, values),
  };
}

/** Substitute `%s` placeholders left to right. */
function format(template: string, values: readonly string[]): string {
  let index = 0;
  return template.replace(/%s/g, () => values[index++] ?? '');
}
