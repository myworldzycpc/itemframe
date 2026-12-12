/**
 * Command line entry point.
 *
 * Hand-rolled argument parsing keeps the CLI dependency-free, which matters for
 * a build tool that people run once and forget: no lockfile drift, no transitive
 * advisories, no "why does a pack builder need 80 packages".
 *
 * Conventions:
 *   `--flag`            boolean
 *   `--key value`       string
 *   `--key=value`       string
 *   `--key a --key b`   string list
 *   positional args     collected in `positionals`
 */

import { readFile } from 'node:fs/promises';

import { buildPack, mergePacks, validatePack } from './commands/pack.ts';
import { exportIcons, parseItemList } from './commands/icons.ts';
import { formatBytes } from './fs-utils.ts';

const VERSION = '0.1.0';

/** Parsed command line. */
export interface ParsedArgs {
  readonly command: string[];
  readonly flags: Readonly<Record<string, string | boolean | string[]>>;
  readonly positionals: readonly string[];
}

/** Split `argv` into a command path, flags and positionals. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const command: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  const positionals: string[] = [];

  let index = 0;
  // Leading bare words form the command path until the first flag/positional.
  while (index < argv.length && !argv[index].startsWith('-')) {
    if (command.length < 2 && (argv[index] === 'pack' || argv[index] === 'icons' || argv[index] === 'atlas' || argv[index] === 'help')) {
      command.push(argv[index]);
      index += 1;
      continue;
    }
    break;
  }
  if (command[0] === 'pack' && index < argv.length && !argv[index].startsWith('-') && argv[index] !== undefined) {
    const sub = argv[index];
    if (['build', 'merge', 'validate'].includes(sub)) {
      command.push(sub);
      index += 1;
    }
  }
  if (command[0] === 'icons' && index < argv.length && !argv[index].startsWith('-')) {
    command.push(argv[index]);
    index += 1;
  }

  for (; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const body = token.slice(2);
    const equals = body.indexOf('=');
    if (equals >= 0) {
      flags[body.slice(0, equals)] = body.slice(equals + 1);
      continue;
    }
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      const key = body;
      const existing = flags[key];
      if (existing === undefined) flags[key] = next;
      else if (Array.isArray(existing)) existing.push(next);
      else flags[key] = [existing as string, next];
      index += 1;
    } else {
      flags[body] = true;
    }
  }

  return { command, flags, positionals };
}

/** Read a flag as a string. */
function stringFlag(flags: ParsedArgs['flags'], key: string): string | undefined {
  const value = flags[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[value.length - 1];
  return undefined;
}

/** Read a flag as a list, whether given once or repeatedly. */
function listFlag(flags: ParsedArgs['flags'], key: string): string[] {
  const value = flags[key];
  if (value === undefined) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return [value];
  return [];
}

/** Read a flag as a boolean. */
function boolFlag(flags: ParsedArgs['flags'], key: string): boolean {
  const value = flags[key];
  return value === true || value === 'true' || value === '';
}

const HELP = `ItemFrame CLI ${VERSION}

Usage:
  itemframe-cli pack build   [options]
  itemframe-cli pack merge   <pack...> --out <dir>
  itemframe-cli pack validate <pack>
  itemframe-cli icons        [options]
  itemframe-cli atlas        [options]

Common options:
  --out <dir>            output directory (required for build/merge)
  --verbose              print progress and counts

pack build:
  --client <jar|dir>     client jar or an extracted version directory
  --assets-root <dir>    .minecraft/assets directory (requires --asset-index)
  --asset-index <id>     indexes/<id>.json under --assets-root (e.g. 36)
  --mods <dir|jar>       mod jars (repeatable; directory = every .jar inside)
  --resource-packs <p>   resource pack zip/dir (repeatable)
  --data-packs <p>       data pack zip/dir (repeatable)
  --version <string>     Minecraft version recorded in the manifest
  --locale <locale>      locale for the name index (default en_us)
  --stack-limits <json>  merge a JSON stack-size table into index/stack-limits.json
  --creative-tabs <json> curated creative tabs ({ id, title?, icon?, items }[])
  --skip-recipes         do not build the recipe index (build/merge)
  --clean                delete the output directory first

pack validate:
  Prints errors and warnings; exits non-zero when the pack is invalid.

pack merge:
  Stacks the given packs (lowest priority first), copies the resolved
  assets/data trees, then rebuilds index/ over the merged result so the output
  is a valid prebuilt pack. --clean and --skip-recipes also apply.

pack build filters (repeatable; a file must pass every active filter):
  --include-namespace <ns>  keep only assets|data of this namespace (default: all)
  --include-path <glob>     keep paths matching a glob; * stops at /, ** crosses it
  --exclude-path <glob>     drop paths matching a glob
  --include-id <ns:path>    keep files whose basename is exactly the id's path;
                            a path heuristic, not a dependency walk (no lang,
                            no aliased textures)

icons:
  --pack <dir|jar|zip>   input pack (repeatable; lowest priority first)
  --items <id,id>        item ids to render (repeatable, comma separated)
  --items-file <path>    one id per line, # comments allowed
  --all                  render every item the pack declares
  --entity-models        add the @itemframe/entity-models overlay as the base pack
  --out <dir>            output directory (required)
  --size <px>            icon edge length (default 32)
  --context <name>       display context (default gui)
  --keep-empty           write fully transparent icons instead of skipping them
  --no-manifest          do not write icons.json

Examples:
  itemframe-cli pack build --client 1.21.5.jar --mods ./mods --out ./packs/vanilla
  itemframe-cli pack build --client 1.21.5.jar --assets-root ~/.minecraft/assets --asset-index 36 \
    --include-namespace minecraft --include-path 'assets/minecraft/lang/*' --out ./packs/lang
  itemframe-cli pack build --client 1.21.5.jar --include-namespace elements-plus --out ./packs/mod
  itemframe-cli pack build --client 1.21.5.jar --include-id elements-plus:steel_pipe --out ./packs/pipe
  itemframe-cli pack merge ./packs/base ./packs/mod --out ./packs/merged
  itemframe-cli pack validate ./packs/merged
  itemframe-cli icons --pack ./packs/vanilla --all --size 64 --entity-models --out ./icons
`;

/** Run the CLI. Returns a process exit code. */
export async function run(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv);
  const [group, action] = parsed.command;

  if (!group || boolFlag(parsed.flags, 'help') || group === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (boolFlag(parsed.flags, 'version')) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  const verbose = boolFlag(parsed.flags, 'verbose');
  const log = (message: string) => process.stdout.write(`${message}\n`);

  try {
    if (group === 'pack') {
      switch (action) {
        case 'build': {
          const out = stringFlag(parsed.flags, 'out');
          if (!out) throw new Error('pack build: --out is required');
          const includeNamespaces = listFlag(parsed.flags, 'include-namespace');
          const includePaths = listFlag(parsed.flags, 'include-path');
          const excludePaths = listFlag(parsed.flags, 'exclude-path');
          const includeIds = listFlag(parsed.flags, 'include-id');
          const hasFilters =
            includeNamespaces.length + includePaths.length + excludePaths.length + includeIds.length > 0;
          const report = await buildPack({
            client: stringFlag(parsed.flags, 'client'),
            assetsRoot: stringFlag(parsed.flags, 'assets-root'),
            assetIndex: stringFlag(parsed.flags, 'asset-index'),
            mods: listFlag(parsed.flags, 'mods'),
            resourcePacks: listFlag(parsed.flags, 'resource-packs'),
            dataPacks: listFlag(parsed.flags, 'data-packs'),
            ...(hasFilters
              ? { filters: { includeNamespaces, includePaths, excludePaths, includeIds } }
              : {}),
            version: stringFlag(parsed.flags, 'version'),
            locale: stringFlag(parsed.flags, 'locale'),
            stackLimits: stringFlag(parsed.flags, 'stack-limits'),
            creativeTabs: stringFlag(parsed.flags, 'creative-tabs'),
            skipRecipes: boolFlag(parsed.flags, 'skip-recipes'),
            clean: boolFlag(parsed.flags, 'clean'),
            verbose,
            out,
            log,
          });
          log(
            `Built ${report.files} files (${formatBytes(report.bytes)}) with ${report.indexes.items.length} items, ` +
              `${report.indexes.models.length} models` +
              (report.indexes.recipes ? `, ${report.indexes.recipes.recipes.length} recipes` : ''),
          );
          return 0;
        }
        case 'merge': {
          const out = stringFlag(parsed.flags, 'out');
          if (!out) throw new Error('pack merge: --out is required');
          if (parsed.positionals.length === 0) throw new Error('pack merge: pass at least one pack');
          const result = await mergePacks(parsed.positionals, out, {
            clean: boolFlag(parsed.flags, 'clean'),
            skipRecipes: boolFlag(parsed.flags, 'skip-recipes'),
            verbose,
            log,
          });
          log(`Merged ${result.files} files (${formatBytes(result.bytes)}) into ${out}`);
          return 0;
        }
        case 'validate': {
          const target = parsed.positionals[0];
          if (!target) throw new Error('pack validate: pass a pack directory');
          const report = await validatePack(target);
          for (const warning of report.warnings) process.stdout.write(`warning: ${warning}\n`);
          for (const error of report.errors) process.stderr.write(`error: ${error}\n`);
          if (Object.keys(report.counts).length) {
            log('Indexes:');
            for (const [name, count] of Object.entries(report.counts)) log(`  ${name}: ${count}`);
          }
          log(report.ok ? 'Pack is valid.' : 'Pack is invalid.');
          return report.ok ? 0 : 1;
        }
        default:
          process.stderr.write(`Unknown pack command "${action ?? ''}"\n\n${HELP}`);
          return 2;
      }
    }

    if (group === 'icons') {
      const out = stringFlag(parsed.flags, 'out');
      if (!out) throw new Error('icons: --out is required');

      const packs = listFlag(parsed.flags, 'pack');
      if (packs.length === 0) throw new Error('icons: pass at least one --pack');

      const itemsFile = stringFlag(parsed.flags, 'items-file');
      const fileItems = itemsFile ? parseItemList(await readFile(itemsFile, 'utf8')) : [];
      const flagItems = listFlag(parsed.flags, 'items').flatMap((value) => value.split(','));
      const items = [...flagItems, ...fileItems].map((value) => value.trim()).filter(Boolean);

      const size = Number(stringFlag(parsed.flags, 'size') ?? 32);
      if (!Number.isFinite(size) || size <= 0) throw new Error('icons: --size must be a positive number');

      const context = (stringFlag(parsed.flags, 'context') ?? 'gui') as
        | 'gui'
        | 'ground'
        | 'fixed'
        | 'head'
        | 'thirdperson_righthand'
        | 'thirdperson_lefthand'
        | 'firstperson_righthand'
        | 'firstperson_lefthand';

      const report = await exportIcons({
        packs,
        out,
        ...(boolFlag(parsed.flags, 'all') ? { all: true } : { items }),
        size,
        context,
        entityModels: boolFlag(parsed.flags, 'entity-models'),
        manifest: !boolFlag(parsed.flags, 'no-manifest'),
        skipEmpty: !boolFlag(parsed.flags, 'keep-empty'),
        onProgress: log,
      });

      log(`Wrote ${report.written.length} icon(s) to ${report.out} (${formatBytes(report.bytes)})`);
      if (report.skipped.length > 0) {
        log(`Skipped ${report.skipped.length}:`);
        for (const skip of report.skipped.slice(0, 20)) log(`  ${skip.id}: ${skip.reason}`);
        if (report.skipped.length > 20) log(`  ... and ${report.skipped.length - 20} more`);
      }
      return report.written.length > 0 ? 0 : 1;
    }

    if (group === 'atlas') {
      process.stderr.write('atlas: not implemented yet. See docs/en/cli.md.\n');
      return 2;
    }

    process.stderr.write(`Unknown command "${group}"\n\n${HELP}`);
    return 2;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`error: ${message}\n`);
    if (verbose && error instanceof Error && error.stack) process.stderr.write(`${error.stack}\n`);
    return 1;
  }
}

/** Entry point when executed directly. */
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('bin.ts') || process.argv[1]?.endsWith('bin.js')) {
  run(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
