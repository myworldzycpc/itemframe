#!/usr/bin/env node
/**
 * `itemframe-cli` executable shim.
 *
 * Kept as `.mjs` (not TypeScript) so that `npm i -g itemframe-cli` can run it
 * with nothing but Node: the compiled code lives in `dist/`, this file only wires
 * `process.argv` into it.
 */
import { run } from '../dist/index.js';

const code = await run(process.argv.slice(2));
process.exitCode = code;
