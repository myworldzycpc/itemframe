/**
 * Plan presentation helpers.
 *
 * Both functions are deterministic: map keys are sorted and steps keep the
 * solver's topological order, so snapshot tests and diffable UIs are possible.
 */

import type { Plan, PlanTotals } from './types.ts';

/** Aggregate a plan into the numbers a summary line usually needs. */
export function planTotals(plan: Plan): PlanTotals {
  let crafts = 0;
  for (const step of plan.steps) crafts += step.crafts;
  return {
    steps: plan.steps.length,
    crafts,
    base: sumValues(plan.base),
    stockUsed: sumValues(plan.stockUsed),
    missing: sumValues(plan.missing),
    leftovers: sumValues(plan.leftovers),
    unresolved: plan.unresolved.length,
  };
}

/**
 * Render a plan as human readable text.
 *
 * The output is intentionally plain (no ANSI, no locale-specific formatting) so
 * it can be logged, copied into an issue or asserted in a test as-is.
 */
export function formatPlan(plan: Plan): string {
  const totals = planTotals(plan);
  const lines: string[] = [];
  lines.push(`Crafting plan: ${totals.steps} step(s), ${totals.crafts} craft(s)`);

  if (plan.steps.length === 0) {
    lines.push('  (no crafting needed)');
  } else {
    lines.push('Steps:');
    plan.steps.forEach((step, index) => {
      lines.push(
        `  ${index + 1}. ${step.crafts}× ${step.recipe.id} @ ${step.recipe.station}`,
      );
      if (step.inputs.length > 0) lines.push(`     in:  ${formatCounts(step.inputs)}`);
      if (step.outputs.length > 0) lines.push(`     out: ${formatCounts(step.outputs)}`);
      if (step.leftover.length > 0) lines.push(`     extra: ${formatCounts(step.leftover)}`);
    });
  }

  lines.push(`Base: ${formatMap(plan.base)}`);
  lines.push(`Stock used: ${formatMap(plan.stockUsed)}`);
  lines.push(`Missing: ${formatMap(plan.missing)}`);
  lines.push(`Leftovers: ${formatMap(plan.leftovers)}`);
  lines.push(
    `Unresolved: ${
      plan.unresolved.length === 0
        ? '(none)'
        : plan.unresolved
            .map((entry) =>
              entry.detail === undefined ? `${entry.id} (${entry.reason})` : `${entry.id} (${entry.reason}: ${entry.detail})`,
            )
            .join(', ')
    }`,
  );
  if (plan.warnings.length > 0) {
    lines.push('Warnings:');
    for (const warning of plan.warnings) lines.push(`  - ${warning}`);
  }
  return lines.join('\n');
}

function formatCounts(entries: readonly { id: string; count: number }[]): string {
  return entries.map((entry) => `${entry.id} ×${entry.count}`).join(', ');
}

function formatMap(map: ReadonlyMap<string, number>): string {
  const parts: string[] = [];
  for (const key of [...map.keys()].sort()) {
    const count = map.get(key) ?? 0;
    if (count > 0) parts.push(`${key} ×${count}`);
  }
  return parts.length === 0 ? '(none)' : parts.join(', ');
}

function sumValues(map: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const value of map.values()) total += value;
  return total;
}
