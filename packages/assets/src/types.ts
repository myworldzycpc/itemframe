/**
 * Asset layer contracts.
 *
 * A "pack" here means the same thing Mojang means: an ordered pile of files
 * rooted at either a client jar, a resource pack zip, a data pack folder or a
 * prebuilt directory produced by `itemframe-cli`. Packs override each other by
 * path, and the same pack can carry both `assets/` (client side) and `data/`
 * (server side) trees.
 *
 * Three layers, each usable on its own:
 *
 * 1. {@link PackSource} — bytes by path. Directory, zip, memory, HTTP, and the
 *    content-addressed `asset-index` store Minecraft keeps outside the client
 *    jar.
 * 2. {@link ResourcePack} — one source plus its `pack.mcmeta` and namespace
 *    bookkeeping.
 * 3. {@link PackReader} — the *resolved* view: N packs stacked with override
 *    semantics, namespaced path helpers and JSON parsing.
 *
 * Only layer 3 is what consumers (model, render, recipes, CLI) talk to. Keeping
 * that boundary narrow is what lets the CLI swap a Node filesystem under the
 * browser's `fetch` without touching a single caller.
 */

/** Top-level asset kinds under `assets/<namespace>/`. */
export type AssetKind =
  | 'blockstates'
  | 'models'
  | 'textures'
  | 'lang'
  | 'font'
  | 'sounds'
  | 'particles'
  | 'atlases'
  | 'shaders'
  | 'items';

/** Top-level data kinds under `data/<namespace>/`. */
export type DataKind =
  | 'recipe'
  | 'advancement'
  | 'loot_table'
  | 'tags/item'
  | 'tags/block'
  | 'tags/entity_type'
  | 'damage_type'
  | 'enchantment'
  | 'worldgen';

/**
 * Where a source's bytes come from.
 *
 * `asset-index` is Minecraft's content-addressed `.minecraft/assets` store: the
 * bytes live in `objects/` and are addressed by an index, so it is neither a
 * directory nor a zip as far as a consumer is concerned.
 */
export type PackSourceKind = 'directory' | 'zip' | 'memory' | 'http' | 'asset-index';

/**
 * Byte-level access to one pack.
 *
 * Paths are pack-relative and always use `/`, never a leading slash, e.g.
 * `assets/minecraft/models/item/diamond.json`.
 *
 * All methods resolve to `null` / `[]` instead of rejecting for "missing"; they
 * only reject for I/O failures the caller cannot recover from, and even those
 * are usually surfaced through {@link PackReader.readWithDiagnostics}.
 */
export interface PackSource {
  /** Display name used in diagnostics (`vanilla`, `elements-plus.zip`). */
  readonly name: string;
  readonly kind: PackSourceKind;
  /** Pack root marker; `null` when the source has no `pack.mcmeta`. */
  readonly manifest: PackManifest | null;

  /** True when `path` exists. */
  has(path: string): Promise<boolean>;
  /** Raw bytes, or `null` when missing. */
  read(path: string): Promise<Uint8Array | null>;
  /**
   * Every path under `prefix` (a directory or file prefix).
   * Order is source dependent; callers must sort when they need determinism.
   */
  list(prefix: string): Promise<string[]>;
  /** Release handles (file descriptors, zip indexes). Optional. */
  close?(): Promise<void>;
}

/** One entry in a manifest's `sources` array. */
export interface PackSourceInfo {
  readonly name: string;
  readonly kind?: PackSourceKind;
  /** Content hash of the source archive, when the builder could compute one. */
  readonly sha256?: string;
  readonly minecraft?: string;
}

/**
 * Glob filters recorded by `itemframe-cli pack build`.
 *
 * Filters are applied while *building*, never while loading: a prebuilt pack
 * already contains only the files that passed, so the runtime does not filter
 * again. They are recorded here so a build can be audited and reproduced — "why
 * is this texture missing" is answered by the manifest, not by guessing.
 *
 * The glob dialect is the CLI's: `*` and `?` never cross `/`, `**` does.
 */
export interface PackFilters {
  /** Keep only files under `assets/<ns>/` or `data/<ns>/` for these namespaces. */
  readonly includeNamespaces?: readonly string[];
  /** Keep paths matching at least one of these globs. */
  readonly includePaths?: readonly string[];
  /** Drop paths matching any of these globs. */
  readonly excludePaths?: readonly string[];
  /**
   * Keep files plausibly tied to these ids (`ns:path`).
   *
   * This is a path heuristic, not a dependency walk; the CLI records the ids as
   * given, so the exact rule can change without rewriting old manifests.
   */
  readonly includeIds?: readonly string[];
}

/**
 * `pack.json` written by `itemframe-cli`.
 *
 * This is ItemFrame's own manifest, deliberately separate from `pack.mcmeta`
 * (which describes a *Minecraft* pack). A prebuilt pack carries both: `pack.mcmeta`
 * so it can also be dropped into Minecraft, and `pack.json` so ItemFrame can
 * skip scanning and validate schemas.
 */
export interface PackManifest {
  /** Manifest schema version. Bump only for breaking changes. */
  readonly schema: number;
  /** Human readable pack name. */
  readonly name?: string;
  /** Minecraft version the data was extracted from. */
  readonly minecraft?: string;
  /** Vanilla `pack_format` read from `pack.mcmeta`. */
  readonly packFormat?: number;
  /** ISO timestamp of the build. */
  readonly generatedAt?: string;
  /** Generator name/version, for bug reports. */
  readonly generator?: string;
  /** Every source that was merged, in priority order (lowest first). */
  readonly sources?: readonly PackSourceInfo[];
  /** Namespaces present in the pack. */
  readonly namespaces?: readonly string[];
  /** Which feature groups are usable (`models`, `items`, `recipes`, ...). */
  readonly features?: readonly string[];
  /** Relative paths of precomputed indexes. */
  readonly indexes?: Readonly<Record<string, string>>;
  /** Build-time path filters, when `pack build` was given any. */
  readonly filters?: PackFilters;
  /** sha256 of each file, keyed by path. Omitted in `--no-hash` builds. */
  readonly hashes?: Readonly<Record<string, string>>;
}

/** Severity of a diagnostic produced while reading. */
export type DiagnosticSeverity = 'info' | 'warning' | 'error';

/** One observable problem, e.g. "model missing texture". */
export interface PackDiagnostic {
  readonly severity: DiagnosticSeverity;
  /** Stable code, e.g. `pack/not-found`, `model/missing-texture`. */
  readonly code: string;
  readonly message: string;
  /** Pack-relative or resource path involved. */
  readonly path?: string;
  /** Pack name the problem came from. */
  readonly source?: string;
}

/** Callback for {@link PackReader} diagnostics. */
export type DiagnosticSink = (diagnostic: PackDiagnostic) => void;

/**
 * The resolved, multi-pack view.
 *
 * All `*Id` parameters are resource locations (`namespace:path`); the reader
 * builds the on-disk path, applies override order and parses JSON. Callers never
 * concatenate paths themselves — that is how `assets/` and `data/` drift apart.
 */
export interface PackReader {
  /** Packs from lowest to highest priority. */
  readonly packs: readonly ResourcePack[];
  /** Manifest of the highest-priority pack that has one, if any. */
  readonly manifest: PackManifest | null;
  /** Namespaces discovered across all packs. */
  readonly namespaces: readonly string[];

  // ---- raw access -------------------------------------------------------
  has(path: string): Promise<boolean>;
  readBinary(path: string): Promise<Uint8Array | null>;
  readText(path: string): Promise<string | null>;
  readJSON<T = unknown>(path: string): Promise<T | null>;
  list(prefix: string): Promise<string[]>;

  /**
   * Every definition of `path`, from the highest-priority pack to the lowest.
   *
   * `readJSON` answers "what wins"; this answers "what else is there". The model
   * resolver needs the second question: a high-priority pack may shadow a model
   * with an *unrenderable* placeholder (`builtin/entity`, a `type: "special"`
   * stub), and the next pack down may still hold usable geometry. Silently
   * stopping at the placeholder is how chests end up as flat sprites.
   *
   * Entries whose bytes fail to parse are reported as diagnostics and skipped.
   */
  readLayers<T = unknown>(
    path: string,
  ): Promise<readonly { readonly value: T; readonly source: string }[]>;

  // ---- namespaced access ------------------------------------------------
  /** `assets/<ns>/models/<path>.json` */
  model(id: string): Promise<unknown | null>;
  /** `assets/<ns>/items/<path>.json` (1.21.4+ item definitions) */
  itemDefinition(id: string): Promise<unknown | null>;
  /** `assets/<ns>/blockstates/<path>.json` */
  blockstate(id: string): Promise<unknown | null>;
  /** `assets/<ns>/textures/<path>.png` — bytes, not decoded. */
  texture(id: string): Promise<Uint8Array | null>;
  /** `assets/<ns>/textures/<path>.png.mcmeta` */
  textureMeta(id: string): Promise<unknown | null>;
  /** `assets/<ns>/lang/<locale>.json` */
  language(namespace: string, locale: string): Promise<Record<string, string> | null>;
  /** `data/<ns>/recipe/<path>.json` */
  recipe(id: string): Promise<unknown | null>;
  /** `data/<ns>/tags/item/<path>.json` (or `tags/block` etc). */
  tag(kind: 'item' | 'block' | 'entity_type', id: string): Promise<{ values: unknown[] } | null>;

  // ---- enumeration ------------------------------------------------------
  listModels(namespace?: string): Promise<string[]>;
  listTextures(namespace?: string): Promise<string[]>;
  listRecipes(namespace?: string): Promise<string[]>;
  listTags(kind: 'item' | 'block' | 'entity_type', namespace?: string): Promise<string[]>;
  listNamespaces(): Promise<string[]>;

  /** Attach a diagnostic sink; returns a disposer. */
  onDiagnostic(sink: DiagnosticSink): () => void;
}

/** Options for {@link createPackReader}. */
export interface PackReaderOptions {
  /** Packs, lowest priority first. */
  readonly packs: readonly ResourcePack[];
  /** Optional manifest override (prebuilt packs carry one). */
  readonly manifest?: PackManifest | null;
  readonly onDiagnostic?: DiagnosticSink;
  /** JSON cache size in entries; `0` disables. Defaults to 2048. */
  readonly cacheSize?: number;
}

/** A single pack: a source plus its parsed metadata. */
export interface ResourcePack {
  readonly name: string;
  readonly source: PackSource;
  /** Parsed `pack.mcmeta`, when present. */
  readonly mcmeta: PackMcmeta | null;
  /** Parsed `pack.json`, when present. */
  readonly manifest: PackManifest | null;
  /** Namespaces this pack provides, discovered lazily. */
  namespaces(): Promise<string[]>;
}

/** Vanilla `pack.mcmeta`. */
export interface PackMcmeta {
  readonly pack: {
    readonly pack_format: number;
    readonly description?: unknown;
    readonly supported_formats?: unknown;
  };
  readonly [key: string]: unknown;
}
