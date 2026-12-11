# Documentation index

[简体中文](../zh-Hans/README.md)

Start with [getting started](getting-started.md) if you have never built a pack.
Everything else is reference or rationale.

## Guides

| Page | What it covers |
|---|---|
| [Getting started](getting-started.md) | install, build a pack, render a first icon, open a screen |
| [Packs](packs.md) | pack sources, override order, `pack.json`, index files, diagnostics |
| [Rendering](rendering.md) | `ModelIR`, projection, Canvas/CSS 3D/software surfaces, textures, fonts, icons, the static icon stylesheet |
| [The GUI system](ui.md) | `ScreenView`, slot widgets, `GuiLayer`, progress widgets, `CursorLayer`, `TooltipManager`, fonts, the CSS styling contract, input binding, Ponder prompts, instruction dialogs, modals, UI text |
| [Inventory](inventory.md) | slots, containers, the cursor, `Menu` (pickers/destroy), the click matrix, quick-move, result providers, events |
| [Recipes and the planner](recipes.md) | parsing, matching, placement, dependency graph, patches, `planCrafting` |
| [Presets](presets.md) | every vanilla screen, the furnace simulation, shared inventories, the data models |
| [UI presets](presets-ui.md) | the creative inventory and recipe book panels, and their static stylesheet (`@itemframe/presets/style.css`) |
| [Entity models](entity-models.md) | the opt-in geometry overlay for chests, beds, banners and other entity-rendered items |
| [CLI](cli.md) | `pack build` (filters, asset store), `pack merge`, `pack validate`, programmatic API |
| [Migration](migration.md) | porting the two original sites, old-call-site mapping, checklist |

## Design and background

| Page | What it covers |
|---|---|
| [Architecture](architecture.md) | layering, the four contracts, decisions and their rationale |
| [Limitations](limitations.md) | what is not implemented, why, and the workaround for each gap |
| [Legal](legal.md) | assets, trademarks, licensing — read before shipping |

## Internal (Chinese, working documents)

| Page | What it covers |
|---|---|
| [Assessment](../_internal/assessment.md) | original evaluation of the two sites and the decision to build ItemFrame |
| [Features](../_internal/features.md) | package-by-package feature inventory used during planning |
| [Crafting calculator review](../_internal/crafting-calculator-review.md) | integration review of the external calculator, and why the planner is a rewrite |

## Conventions used in these pages

- import paths are the real package names (`@itemframe/render`, `@itemframe/recipes/planner`, `itemframe`);
- code examples assume the repository layout (`packages/<name>/src`) when they
  name source files;
- behaviour that is specified but not implemented is called out rather than
  described as working;
- links are relative, so the pages render correctly from `docs/en/` on GitHub and in
  a local checkout.
