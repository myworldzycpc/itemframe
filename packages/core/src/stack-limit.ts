/**
 * Stack size resolution.
 *
 * Vanilla stack limits are data, not code: `max_stack_size` is an item
 * component in modern versions, `stackSize` was a field in older ones, and mods
 * routinely change it. The original sites hard-coded a table plus some regexes,
 * which silently mis-stacks every modded item.
 *
 * {@link StackLimitResolver} layers four sources, highest priority first:
 *
 * 1. the `minecraft:max_stack_size` component on the concrete stack;
 * 2. an explicit `id → limit` map (typically built from the pack's item index);
 * 3. caller-supplied pattern rules (for hosts without item data);
 * 4. the default limit (64).
 */

import { DEFAULT_STACK_LIMIT } from './constants.ts';
import { getDeclaredMaxStackSize, type ItemStack } from './item-stack.ts';
import { idPath } from './resource-location.ts';

/** A regexp → limit rule applied to the item *path*. */
export interface StackLimitRule {
  readonly pattern: RegExp;
  readonly limit: number;
}

/** Options for {@link StackLimitResolver}. */
export interface StackLimitResolverOptions {
  /** Fallback limit. Defaults to 64. */
  readonly defaultLimit?: number;
  /** Explicit per-id limits, usually read from the pack. */
  readonly limits?: Readonly<Record<string, number>> | Map<string, number>;
  /** Pattern rules, checked in order. */
  readonly rules?: readonly StackLimitRule[];
}

/**
 * Rules that reproduce vanilla behaviour closely enough for hosts that have no
 * item data at all. Order matters: the first match wins.
 */
export const DEFAULT_STACK_LIMIT_RULES: readonly StackLimitRule[] = Object.freeze([
  { pattern: /_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots)$/, limit: 1 },
  { pattern: /_(bow|crossbow|trident|shield|elytra|fishing_rod|flint_and_steel|shears|carrot_on_a_stick|warped_fungus_on_a_stick)$/, limit: 1 },
  { pattern: /_(bucket|water_bucket|lava_bucket|milk_bucket|powder_snow_bucket)$/, limit: 1 },
  { pattern: /^(potion|splash_potion|lingering_potion|honey_bottle|mushroom_stew|rabbit_stew|beetroot_soup|suspicious_stew)$/, limit: 1 },
  { pattern: /_(boat|chest_boat|raft|chest_raft|minecart|horse_armor|wolf_armor)$/, limit: 1 },
  { pattern: /_(bed|bundle|shulker_box)$/, limit: 1 },
  { pattern: /_(banner|sign|hanging_sign)$/, limit: 16 },
  { pattern: /^(snowball|egg|ender_pearl|armor_stand|bucket|saddle|name_tag|totem_of_undying)$/, limit: 16 },
  { pattern: /_spawn_egg$/, limit: 64 },
]);

/** Resolves stack limits for ids and stacks. */
export class StackLimitResolver {
  private readonly defaultLimit: number;
  private readonly limits = new Map<string, number>();
  private rules: readonly StackLimitRule[];
  /** Cache keyed by id; invalidated whenever the explicit map changes. */
  private readonly cache = new Map<string, number>();

  constructor(options: StackLimitResolverOptions = {}) {
    this.defaultLimit = options.defaultLimit ?? DEFAULT_STACK_LIMIT;
    this.rules = options.rules ?? [];
    if (options.limits) {
      const entries =
        options.limits instanceof Map
          ? options.limits.entries()
          : Object.entries(options.limits);
      for (const [id, limit] of entries) {
        if (Number.isFinite(limit) && limit > 0) this.limits.set(id, Math.floor(limit));
      }
    }
  }

  /** Merge additional explicit limits (pack overlays, user config). */
  addLimits(limits: Readonly<Record<string, number>> | Map<string, number>): void {
    const entries =
      limits instanceof Map ? limits.entries() : Object.entries(limits);
    for (const [id, limit] of entries) {
      if (Number.isFinite(limit) && limit > 0) {
        this.limits.set(id, Math.floor(limit));
        this.cache.delete(id);
      }
    }
  }

  /** Add a pattern rule; later rules are checked after earlier ones. */
  addRule(rule: StackLimitRule): void {
    this.rules = [...this.rules, rule];
    this.cache.clear();
  }

  /** Limit for a bare id (ignores stack components). */
  forId(id: string): number {
    const cached = this.cache.get(id);
    if (cached !== undefined) return cached;

    let limit = this.limits.get(id);
    if (limit === undefined) {
      const path = idPath(id);
      for (const rule of this.rules) {
        if (rule.pattern.test(path)) {
          limit = rule.limit;
          break;
        }
      }
    }
    const resolved = limit ?? this.defaultLimit;
    this.cache.set(id, resolved);
    return resolved;
  }

  /** Limit for a concrete stack; component data wins over the id table. */
  forStack(stack: ItemStack): number {
    const declared = getDeclaredMaxStackSize(stack);
    if (declared !== null) return declared;
    return this.forId(stack.id);
  }

  /** Convenience: clamp a count to the limit for `id`. */
  clamp(id: string, count: number): number {
    const limit = this.forId(id);
    return Math.max(1, Math.min(limit, Math.floor(count)));
  }
}

/** Default resolver with vanilla-ish pattern rules. */
export function createStackLimitResolver(
  options: StackLimitResolverOptions = {},
): StackLimitResolver {
  return new StackLimitResolver({
    ...options,
    rules: options.rules ?? DEFAULT_STACK_LIMIT_RULES,
  });
}
