/**
 * Item model definitions (1.21.4+) and legacy `overrides`.
 *
 * Modern Minecraft splits "what an item looks like" out of the model file: a
 * small definition in `assets/<ns>/items/<id>.json` says *which* model to use
 * depending on stack state, and optionally how to tint it. That is the only way
 * to express bows, crossbows, clocks, compasses, `custom_model_data` variants and
 * potion colours without a hard-coded table.
 *
 * This module evaluates that definition into a list of concrete model choices.
 * It is pure and synchronous: reading the files is the resolver's job, choosing
 * between them is this one's. A list — not a single model — because
 * `minecraft:composite` legitimately stacks several models for one item.
 */

import { getCustomModelData, getDamage, getMaxDamage, idPath, type ItemStack } from '@itemframe/core';

import type { RawTransformation } from './transform.ts';
import { parseTintSource, type TintSource } from './tint.ts';

/** One node of an item model definition graph. */
export interface RawModelDefinitionNode {
  readonly type?: string;
  /** Concrete model id for `minecraft:model`. */
  readonly model?: string;
  /** Tint list for `minecraft:model`. */
  readonly tints?: readonly unknown[];
  /** Children of `minecraft:composite`. */
  readonly models?: readonly RawModelDefinitionNode[];
  /**
   * Model-space transform attached to this node (`minecraft:model` and
   * `minecraft:composite` children). See `transform.ts`.
   */
  readonly transformation?: RawTransformation;
  /** Property driving `range_dispatch` / `select` / `condition`. */
  readonly property?: string;
  readonly scale?: number;
  readonly entries?: readonly { threshold: number; model: RawModelDefinitionNode }[];
  readonly cases?: readonly { when: unknown; model: RawModelDefinitionNode }[];
  readonly fallback?: RawModelDefinitionNode;
  readonly on_true?: RawModelDefinitionNode;
  readonly on_false?: RawModelDefinitionNode;
  /** `select` overload: index into `custom_model_data` floats. */
  readonly index?: number;
  /** `condition` operand(s). */
  readonly predicate?: unknown;
  readonly value?: unknown;
}

/** A file in `assets/<ns>/items/`. */
export interface RawItemDefinition {
  readonly model: RawModelDefinitionNode;
}

/** One resolved model plus the tint list that applies to its tint indices. */
export interface ItemModelChoice {
  readonly modelId: string;
  readonly tints: readonly TintSource[];
  /** Transform to apply to this choice's model before display (see `transform.ts`). */
  readonly transformation?: RawTransformation;
}

/** Context needed to evaluate a definition. */
export interface ItemModelContext {
  readonly stack?: ItemStack | null;
  /** Game time in ticks, for `minecraft:time` dispatchers. */
  readonly time?: number;
  /** Overrides for properties ItemFrame cannot derive (score, context dimension...). */
  readonly properties?: Readonly<Record<string, number | string | boolean>>;
}

const BUILTIN_PREFIX = 'minecraft:';

/** Strip the namespace so `minecraft:model` and `model` behave the same. */
function localType(node: RawModelDefinitionNode): string {
  const type = node.type ?? 'model';
  return type.startsWith(BUILTIN_PREFIX) ? type.slice(BUILTIN_PREFIX.length) : type;
}

/**
 * Evaluate a definition into the list of models that should be drawn.
 *
 * Unknown dispatcher types fall back to their `fallback`, then to an empty list,
 * so a modded definition degrades to "no icon" instead of throwing mid-render.
 */
export function evaluateModelDefinition(
  node: RawModelDefinitionNode | undefined,
  context: ItemModelContext = {},
): ItemModelChoice[] {
  if (!node) return [];

  switch (localType(node)) {
    case 'empty':
      return [];

    case 'model': {
      if (!node.model) return [];
      const tints = Array.isArray(node.tints) ? node.tints.map(parseTintSource) : [];
      return [
        {
          modelId: normalizeModelId(node.model),
          tints,
          ...(node.transformation ? { transformation: node.transformation } : {}),
        },
      ];
    }

    case 'special': {
      // `minecraft:special` is vanilla's "this item is rendered by an entity
      // renderer, not by a model": banners, beds, chests, shulker boxes, skulls and
      // conduits. A web page has no entity renderer, so the entity-model overlay
      // ships a hand-authored `models/item/<id>.json` for exactly those items.
      // Pointing the definition at that id lets the resolver pick the overlay's
      // geometry up — the normal legacy probe cannot, because the pack index only
      // lists the main pack's models and filters overlay-only ids out.
      const stack = context.stack;
      if (!stack) return [];
      // The node's `transformation` is authored against vanilla's entity-model
      // space, but the overlay model replaces that entity entirely and is already
      // authored in item space, so it must not be applied again here.
      return [{ modelId: normalizeModelId(`item/${idPath(stack.id)}`), tints: [] }];
    }

    case 'composite': {
      const out: ItemModelChoice[] = [];
      for (const child of node.models ?? []) out.push(...evaluateModelDefinition(child, context));
      return out;
    }

    case 'range_dispatch': {
      const value = readProperty(node.property, context) * (node.scale ?? 1);
      const entries = [...(node.entries ?? [])].sort((a, b) => a.threshold - b.threshold);
      let chosen: RawModelDefinitionNode | undefined;
      for (const entry of entries) {
        if (value >= entry.threshold) chosen = entry.model;
        else break;
      }
      return evaluateModelDefinition(chosen ?? node.fallback, context);
    }

    case 'select': {
      const value = readRawProperty(node.property, context, node.index ?? 0);
      for (const entry of node.cases ?? []) {
        if (caseMatches(entry.when, value)) return evaluateModelDefinition(entry.model, context);
      }
      return evaluateModelDefinition(node.fallback, context);
    }

    case 'condition': {
      const pass = evaluateCondition(node, context);
      return evaluateModelDefinition(pass ? node.on_true : node.on_false, context);
    }

    default:
      return evaluateModelDefinition(node.fallback, context);
  }
}

/** `item/diamond_sword` → `minecraft:item/diamond_sword`, without touching namespaces. */
export function normalizeModelId(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`;
}

/**
 * Numeric value of a dispatch property.
 *
 * These are the properties that make sense for an icon in a page. Anything
 * requiring a live game (scores, entity context) yields `0`, which selects the
 * `fallback` model — the same thing vanilla shows before the state is known.
 */
export function readProperty(property: string | undefined, context: ItemModelContext): number {
  const raw = readRawProperty(property, context, 0);
  return typeof raw === 'number' ? raw : 0;
}

function readRawProperty(
  property: string | undefined,
  context: ItemModelContext,
  index: number,
): number | string | boolean {
  const key = (property ?? '').replace(/^minecraft:/, '');
  const override = context.properties?.[key];
  if (override !== undefined) return override;

  const stack = context.stack ?? null;
  switch (key) {
    case 'custom_model_data': {
      const data = getCustomModelData(stack);
      const value = data?.floats[index];
      if (typeof value === 'number') return value;
      const stringValue = data?.strings?.[index];
      return stringValue ?? 0;
    }
    case 'damage': {
      const max = getMaxDamage(stack);
      if (!max) return 0;
      return Math.min(1, Math.max(0, getDamage(stack) / max));
    }
    case 'count':
      return stack?.count ?? 0;
    // Icons are drawn in a GUI slot, so `display_context` must select the `gui`
    // branch (a spear held in the hand is a different model). Hosts can still
    // override the value through `context.properties`.
    case 'display_context':
      return 'gui';
    case 'time':
      return context.time ?? 0;
    case 'compass':
    case 'crossbow/pull':
    case 'use_duration':
    case 'use_cycle':
    case 'pull':
      return 0;
    case 'trim_material':
      return String((stack?.components as Record<string, unknown> | undefined)?.['minecraft:trim'] ?? '');
    default:
      return 0;
  }
}

function caseMatches(when: unknown, value: number | string | boolean): boolean {
  if (Array.isArray(when)) return when.some((entry) => caseMatches(entry, value));
  if (typeof when === 'string' && typeof value === 'string') {
    return when.replace(/^minecraft:/, '') === value.replace(/^minecraft:/, '');
  }
  return when === value;
}

function evaluateCondition(node: RawModelDefinitionNode, context: ItemModelContext): boolean {
  const key = (node.property ?? '').replace(/^minecraft:/, '');
  const stack = context.stack ?? null;
  switch (key) {
    case 'has_component': {
      const value = node.value;
      if (typeof value !== 'string') return false;
      return stack?.components ? hasComponent(stack.components, value) : false;
    }
    case 'damaged':
      return getDamage(stack) > 0;
    case 'broken': {
      const max = getMaxDamage(stack);
      return max > 0 && getDamage(stack) >= max;
    }
    case 'using_item':
    case 'fishing_rod_cast':
    case 'selected':
      return Boolean(context.properties?.[key] ?? false);
    default:
      return false;
  }
}

function hasComponent(components: Readonly<Record<string, unknown>>, id: string): boolean {
  const namespaced = id.includes(':') ? id : `minecraft:${id}`;
  return namespaced in components || namespaced.replace('minecraft:', '') in components;
}

/**
 * Legacy `overrides` (pre-1.21.4 models).
 *
 * Vanilla scans the list and keeps the *last* matching entry, which is how
 * ascending `damage` thresholds work. Reproducing that exactly matters: taking
 * the first match would break every durability-based texture.
 */
export function evaluateOverrides(
  overrides: readonly { predicate: Readonly<Record<string, number>>; model?: string }[],
  context: ItemModelContext = {},
): string | null {
  let chosen: string | null = null;
  for (const override of overrides) {
    if (!override.model) continue;
    let matches = true;
    for (const [key, threshold] of Object.entries(override.predicate)) {
      const actual = readProperty(key, context);
      if (actual < threshold) {
        matches = false;
        break;
      }
    }
    if (matches) chosen = normalizeModelId(override.model);
  }
  return chosen;
}
