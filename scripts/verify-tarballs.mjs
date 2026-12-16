#!/usr/bin/env node
/**
 * Verify that every published package's tarball would be complete.
 *
 * `dist/` is gitignored and produced by `prepack` (see `scripts/prepack.mjs`), so
 * a manifest check must run *through* npm rather than reading the working tree:
 * each package is packed with `npm pack --dry-run --json`, which executes its
 * `prepack` hook first and then lists the files npm would actually publish.
 *
 * The script starts from a clean state by default and asserts, per package:
 *
 * - every `exports` target (`dist/...` and the `source` `src/...`) is in the tarball;
 * - every `bin` target is in the tarball;
 * - every source stylesheet has its copied `dist/<name>.css` (they are not a
 *   `tsc` product, so they are the easiest thing to lose on a clean checkout);
 * - `dist/index.js` is non-empty, `LICENSE` is present;
 * - scoped packages declare `publishConfig.access = "public"` (without it npm
 *   defaults them to restricted and a free-org publish fails with 402);
 * - no game assets leaked (`assets/minecraft`, `*.png`, `*.ogg`, `*.jar`) — the
 *   legal checklist in the docs legal pages.
 *
 * Usage:
 *   node scripts/verify-tarballs.mjs            # clean, pack (runs prepack), assert
 *   node scripts/verify-tarballs.mjs --no-clean # same without removing dist first
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const packagesDir = join(root, 'packages');
const fromClean = !process.argv.includes('--no-clean');

/** npm's own JS entry when run through `npm run`, else the PATH executable. */
function npmInvocation() {
  const execPath = process.env.npm_execpath;
  if (execPath) return { command: process.execPath, prefix: [execPath] };
  if (process.platform === 'win32') return { command: 'npm.cmd', prefix: [], shell: true };
  return { command: 'npm', prefix: [] };
}

function runNpm(args, cwd) {
  const { command, prefix, shell } = npmInvocation();
  return spawnSync(command, [...prefix, ...args], {
    cwd,
    encoding: 'utf8',
    shell: Boolean(shell),
    env: { ...process.env, npm_config_loglevel: 'error', npm_config_update_notifier: 'false' },
  });
}

function runScript(label, script) {
  const result = spawnSync(process.execPath, [script], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`${label} failed (exit ${result.status ?? '?'})`);
    process.exit(result.status ?? 1);
  }
}

/** Collect every `./...` path referenced by a manifest's exports/bin. */
function requiredPaths(manifest) {
  const required = new Set(['package.json', 'LICENSE']);
  const visit = (value) => {
    if (typeof value === 'string') {
      if (value.startsWith('./')) required.add(value.slice(2));
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value && typeof value === 'object') {
      for (const entry of Object.values(value)) visit(entry);
    }
  };
  visit(manifest.exports);
  visit(manifest.bin);
  if (manifest.main) visit(manifest.main);
  if (manifest.types) visit(manifest.types);
  return [...required].sort();
}

const FORBIDDEN = /(^|\/)assets\/minecraft\/|\.(png|ogg|jar)$/i;

const packages = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, 'package.json')))
  .map((entry) => entry.name)
  .sort();

if (fromClean) {
  runScript('clean', join(root, 'scripts', 'clean.mjs'));
}

const failures = [];
let checked = 0;

for (const name of packages) {
  const dir = join(packagesDir, name);
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (manifest.private === true) continue;
  if (manifest.name.startsWith('@') && manifest.publishConfig?.access !== 'public') {
    failures.push(`${manifest.name}: scoped package must declare publishConfig.access = "public"`);
    continue;
  }

  const result = runNpm(['pack', '--dry-run', '--json'], dir);
  if (result.status !== 0) {
    failures.push(`${manifest.name}: npm pack failed\n${(result.stderr ?? '').trim()}`);
    continue;
  }
  let pack;
  try {
    const stdout = result.stdout ?? '';
    const start = stdout.indexOf('[');
    const end = stdout.lastIndexOf(']');
    if (start < 0 || end < start) throw new Error('no JSON array in stdout');
    const parsed = JSON.parse(stdout.slice(start, end + 1));
    pack = parsed[parsed.length - 1];
  } catch (error) {
    failures.push(`${manifest.name}: could not parse npm pack output (${error.message})`);
    continue;
  }

  const files = new Map(pack.files.map((file) => [file.path, file]));
  const problems = [];
  const need = (path, { nonEmpty = false } = {}) => {
    const entry = files.get(path);
    if (!entry) {
      problems.push(`missing ${path}`);
      return;
    }
    if (nonEmpty && !(entry.size > 0)) problems.push(`empty ${path}`);
  };

  for (const path of requiredPaths(manifest)) {
    need(path, { nonEmpty: path.startsWith('dist/') });
  }
  // Stylesheets are copied by scripts/copy-css.mjs, not emitted by tsc: assert
  // every source stylesheet reached dist under the name the exports promise.
  for (const file of readdirSync(join(dir, 'src')).filter((entry) => entry.endsWith('.css'))) {
    need(`dist/${file}`, { nonEmpty: true });
  }
  need('dist/index.js', { nonEmpty: true });
  need('src/index.ts');

  for (const path of files.keys()) {
    if (FORBIDDEN.test(path)) problems.push(`forbidden asset ${path}`);
  }

  if (problems.length > 0) {
    failures.push(`${manifest.name}:\n  - ${problems.join('\n  - ')}`);
  } else {
    checked += 1;
    const distCount = [...files.keys()].filter((path) => path.startsWith('dist/')).length;
    console.log(`ok ${manifest.name} — ${files.size} files, ${distCount} in dist/`);
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} package(s) failed tarball verification:\n`);
  for (const failure of failures) console.error(failure + '\n');
  process.exit(1);
}

console.log(`\nAll ${checked} package tarballs are complete.`);
