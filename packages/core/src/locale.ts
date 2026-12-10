/**
 * Localisation.
 *
 * Language data arrives as `assets/<ns>/lang/<locale>.json` files inside packs,
 * exactly like vanilla. The original sites hard-coded Chinese UI strings and
 * used bare item paths as name keys, which broke as soon as a mod namespace or a
 * second locale appeared. Here:
 *
 * - keys are full `item.<namespace>.<path>` style translation keys;
 * - lookups go through a fallback chain (`zh_cn` → `zh` → `en_us`) per namespace;
 * - UI chrome uses the library's own `itemframe.*` keys so a host can translate
 *   the widgets without touching the pack.
 */

/** A locale id such as `en_us` or `zh_cn`. */
export type LocaleId = string;

/** Flat `key -> template` language map. */
export type LocaleData = Readonly<Record<string, string>>;

/** Replacement values accepted by {@link Locale.translate}. */
export type TranslateArgs = readonly (string | number)[] | Record<string, string | number>;

/**
 * Build the translation key for an item / block.
 *
 * Vanilla uses `item.minecraft.diamond` and mods use `item.<namespace>.<path>`;
 * some old mods only ship `item.<path>`, so {@link Locale} also tries the
 * namespace-less form as a last resort.
 */
export function itemNameKey(id: string, kind: 'item' | 'block' = 'item'): string {
  const colon = id.indexOf(':');
  const namespace = colon < 0 ? 'minecraft' : id.slice(0, colon);
  const path = colon < 0 ? id : id.slice(colon + 1);
  return `${kind}.${namespace}.${path}`;
}

/**
 * Translation store with per-namespace, per-locale layers and a fallback chain.
 *
 * Layers are kept separately because packs override each other per file: a
 * resource pack may replace `minecraft:lang/en_us.json` while a mod adds its own
 * namespace. Flattening them at load time would lose that ordering.
 */
export class Locale {
  /** Locale used when a key is missing everywhere else. */
  readonly fallback: LocaleId;
  /** Currently selected locale. */
  locale: LocaleId;

  /** namespace -> locale -> data */
  private readonly layers = new Map<string, Map<LocaleId, LocaleData>>();
  /** Cache of `name -> display` resolved from `*.info` style keys. */
  private readonly resolved = new Map<string, string>();

  constructor(options: { locale?: LocaleId; fallback?: LocaleId } = {}) {
    this.locale = options.locale ?? 'en_us';
    this.fallback = options.fallback ?? 'en_us';
  }

  /**
   * Register (or replace) one language file.
   * Later calls for the same namespace+locale replace earlier ones, matching
   * pack override semantics.
   */
  add(namespace: string, locale: LocaleId, data: LocaleData): void {
    let byLocale = this.layers.get(namespace);
    if (!byLocale) {
      byLocale = new Map();
      this.layers.set(namespace, byLocale);
    }
    byLocale.set(locale.toLowerCase(), data);
    this.resolved.clear();
  }

  /** Merge extra keys into an existing language file. */
  merge(namespace: string, locale: LocaleId, data: LocaleData): void {
    const existing = this.layers.get(namespace)?.get(locale.toLowerCase()) ?? {};
    this.add(namespace, locale, { ...existing, ...data });
  }

  /** All locales known for a namespace. */
  locales(namespace = 'minecraft'): LocaleId[] {
    return [...(this.layers.get(namespace)?.keys() ?? [])];
  }

  /**
   * Fallback chain for a locale: `zh_cn` → `zh` → fallback → `en_us`.
   * `xx_yy` style ids degrade to their language part, which is what vanilla does.
   */
  chain(locale: LocaleId = this.locale): LocaleId[] {
    const out: LocaleId[] = [];
    const push = (value: LocaleId) => {
      const lower = value.toLowerCase();
      if (lower && !out.includes(lower)) out.push(lower);
    };
    push(locale);
    const underscore = locale.indexOf('_');
    if (underscore > 0) push(locale.slice(0, underscore));
    push(this.fallback);
    push('en_us');
    return out;
  }

  /** Raw template lookup without interpolation. */
  raw(key: string, locale: LocaleId = this.locale): string | undefined {
    const chain = this.chain(locale);
    // Explicit namespace: `namespace:key`.
    const colon = key.indexOf(':');
    if (colon > 0) {
      const namespace = key.slice(0, colon);
      const rest = key.slice(colon + 1);
      const byLocale = this.layers.get(namespace);
      if (byLocale) {
        for (const candidate of chain) {
          const value = byLocale.get(candidate)?.[rest];
          if (value !== undefined) return value;
        }
      }
      // Fall through to the global search below: some packs put namespaced keys
      // straight into `minecraft:lang` without a namespace marker.
    }
    for (const byLocale of this.layers.values()) {
      for (const candidate of chain) {
        const value = byLocale.get(candidate)?.[key];
        if (value !== undefined) return value;
      }
    }
    return undefined;
  }

  /** True when `key` resolves to something other than the key itself. */
  has(key: string, locale: LocaleId = this.locale): boolean {
    return this.raw(key, locale) !== undefined;
  }

  /**
   * Translate a key.
   *
   * Missing keys return `fallbackText` when provided, otherwise the key itself —
   * the same behaviour as vanilla, and the reason pack authors can spot
   * untranslated entries in a UI.
   */
  translate(
    key: string,
    args?: TranslateArgs,
    options: { locale?: LocaleId; fallbackText?: string } = {},
  ): string {
    const template = this.raw(key, options.locale ?? this.locale);
    if (template === undefined) return options.fallbackText ?? key;
    return args === undefined ? template : formatTemplate(template, args);
  }

  /**
   * Display name for an item/block id.
   *
   * Tries `item.<ns>.<path>`, then `block.<ns>.<path>`, then the legacy
   * `item.<path>`, and finally a title-cased path so a mod without a lang file
   * still shows something readable.
   */
  itemName(id: string, locale: LocaleId = this.locale): string {
    const cacheKey = `${locale}\u0000${id}`;
    const cached = this.resolved.get(cacheKey);
    if (cached !== undefined) return cached;

    const colon = id.indexOf(':');
    const namespace = colon < 0 ? 'minecraft' : id.slice(0, colon);
    const path = colon < 0 ? id : id.slice(colon + 1);
    const candidates = [
      `${namespace}:item.${namespace}.${path}`,
      `${namespace}:block.${namespace}.${path}`,
      `item.${namespace}.${path}`,
      `block.${namespace}.${path}`,
      `item.${path}`,
    ];
    for (const key of candidates) {
      const value = this.raw(key, locale);
      if (value !== undefined) {
        this.resolved.set(cacheKey, value);
        return value;
      }
    }
    const guessed = humanizePath(path);
    this.resolved.set(cacheKey, guessed);
    return guessed;
  }

  /** Every key across all namespaces, for debugging and docs tooling. */
  keys(): string[] {
    const out = new Set<string>();
    for (const byLocale of this.layers.values()) {
      for (const data of byLocale.values()) {
        for (const key of Object.keys(data)) out.add(key);
      }
    }
    return [...out];
  }
}

/** `dark_oak_planks` → `Dark Oak Planks`. */
export function humanizePath(path: string): string {
  return path
    .split('/')
    .pop()!
    .split('_')
    .filter(Boolean)
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(' ');
}

/**
 * Expand `%s`, `%1$s` and `%{name}` placeholders.
 *
 * Vanilla uses `%s` for sequential and `%1$s` for positional substitution; LAN
 * files in the wild use both. Named `%{name}` placeholders are an ItemFrame
 * addition for UI strings (`mining.speed` style) that read better than `%s`.
 */
export function formatTemplate(template: string, args: TranslateArgs): string {
  if (Array.isArray(args)) {
    let sequential = 0;
    return template
      .replace(/%(\d+)\$s/g, (match, index: string) => {
        const value = (args as readonly (string | number)[])[Number(index) - 1];
        return value === undefined ? match : String(value);
      })
      .replace(/%s/g, (match) => {
        const value = (args as readonly (string | number)[])[sequential];
        sequential += 1;
        return value === undefined ? match : String(value);
      });
  }
  return template.replace(/%\{(\w+)\}/g, (match, name: string) => {
    const value = (args as Record<string, string | number>)[name];
    return value === undefined ? match : String(value);
  });
}
