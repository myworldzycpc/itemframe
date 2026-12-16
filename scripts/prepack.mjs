#!/usr/bin/env node
/**
 * `prepack` hook for every workspace package.
 *
 * `dist/` is gitignored, so a tarball built from a clean checkout would only
 * contain `src/` — while every package's `exports` and `bin` point into `dist/`.
 * npm runs `prepack` in the package being packed (`npm pack` / `npm publish`), so
 * each workspace runs this script to build every package's JS, declarations and
 * copied stylesheets before npm collects `files`.
 *
 * It is incremental: when every package already has `dist/index.js`, only an
 * incremental `tsc -b` and the CSS copy run, so publishing the whole workspace
 * does not rebuild from scratch for every package. From a clean checkout the
 * first pack performs a clean build.
 *
 * Usage: invoked by npm via each package's `prepack` script, or directly:
 *   node scripts/prepack.mjs [--clean]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const packagesDir = join(root, 'packages');

/**
 * Run a script with Node; exit on failure.
 *
 * Child stdout is forwarded to *stderr*: npm lifecycle output shares stdout with
 * `npm pack --json`, and the build log must not corrupt that JSON.
 */
function run(label, script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  if (result.stdout) process.stderr.write(result.stdout);
  if (result.error) {
    console.error(`prepack: could not run ${label}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`prepack: ${label} failed (exit ${result.status ?? '?'})`);
    process.exit(result.status ?? 1);
  }
}

const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
if (!existsSync(tsc)) {
  console.error('prepack: typescript is not installed — run `npm ci` first');
  process.exit(1);
}

const packageDirs = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, 'package.json')))
  .map((entry) => join(packagesDir, entry.name));

const forceClean = process.argv.includes('--clean');
const missingDist = packageDirs.some((dir) => !existsSync(join(dir, 'dist', 'index.js')));
if (forceClean || missingDist) {
  console.error(`prepack: ${forceClean ? 'clean build requested' : 'dist/ missing'} — full build`);
  run('clean', join(root, 'scripts', 'clean.mjs'));
}

run('tsc -b', tsc, ['-b']);
run('copy-css', join(root, 'scripts', 'copy-css.mjs'));
console.error('prepack: dist/ is ready');
