# Assets, trademarks and licensing

ItemFrame renders Minecraft content. That sentence is fine; the next one has to be
careful: **the library ships no Minecraft content.**

## 1. What ItemFrame's licence covers

The source code in this repository is MIT licensed (see [LICENSE](../../LICENSE)).
That covers:

- TypeScript and CSS written by the ItemFrame contributors;
- the documentation in `docs/`;
- the example pages, except where an example is explicitly documented as loading
  user-supplied assets;
- original artwork, if any is added under `packages/*/assets/`.

## 2. What it does not cover, and never includes

Mojang's [Usage Guidelines](https://www.minecraft.net/en-us/usage-guidelines)
define "assets" broadly: code, graphics, textures, images, models, sounds, music,
language files. Redistributing them is not permitted without a separate licence.

Therefore this repository must not contain, and pull requests must not add:

- `assets/minecraft/**` from a client jar;
- `data/minecraft/**` from a client jar or server jar;
- `*.png` item/block textures, GUI textures, font atlases;
- `*.ogg` sounds;
- `lang/*.json` files copied from the game;
- `.jar`, `.zip` or `.pack` files containing any of the above;
- derived atlases or pre-rendered icon sheets built from the above.

The `.gitignore` excludes the conventional output locations (`.packs/`,
`examples/**/pack/`, `demo-dist/`) so a local build cannot be committed by
accident.

## 3. How users supply assets

Three supported routes, all of which keep the bytes on the user's machine or
server:

1. **Build a pack locally** with `itemframe-cli pack build` from a client jar,
   mods and resource packs the user owns, then serve that directory. This is the
   recommended route for a wiki or a personal site.
2. **Point at an existing CDN** that the user operates.
3. **Drag-and-drop a resource pack** in the browser via the File API; the pack is
   read in memory and never uploaded.

ItemFrame's demo pages therefore start empty and show a "load a pack" prompt
rather than bundling textures.

## 4. Trademarks

- "Minecraft" is a trademark of Mojang Studios / Microsoft.
- ItemFrame is **not** an official Minecraft product, and is not approved by or
  associated with Mojang Studios or Microsoft. The README and every published
  package description must say so.
- The package name `itemframe` deliberately avoids the word "Minecraft". Keywords
  mention it for discoverability, which the guidelines tolerate; the product name
  does not.
- Screenshots in documentation must not suggest endorsement.

## 5. The one package that ships geometry: `@itemframe/entity-models`

That package contains cuboid **item model JSON** for items vanilla renders as
entities (chests, beds, banners, shulker boxes, skulls). It is opt-in, separate
from the core packages, and contains no textures.

Its inclusion rule is mechanical rather than a judgement call: geometry is shipped
only for items the vanilla client draws with an entity renderer (`type: "special"`
item definitions or `builtin/entity` placeholders, so the client file has no
`elements`). That is what makes the geometry an original work rather than a
derivative of a Mojang asset. `scripts/generate-special-bases.mjs` reproduces the
base models from the hand-authored source set; the provenance rule and audit result
are in
[`packages/entity-models/PROVENANCE.md`](../../packages/entity-models/PROVENANCE.md).

Everything below still applies: no textures, no sounds, no language files.

## 6. Third-party code that informed the design

- The two original sites (`randommech-site-fork`, `mech-site`) were written by the
  same author and are the direct source of the behaviour specs. Their code was
  re-architected, not copied; where a formula or constant survived (the GUI
  shading table, the CSS `matrix3d` conversion, the affine clip trick) it is
  because it encodes a fact about the game, not an expression of authorship.
- `crafting-calculator` (GPLv3) informed the *problem statement* for the planner.
  Its implementation is not used: the planner here is an independent, deterministic
  solver with a different algorithm. No code, recipe data or icons from that
  project are included. See [crafting-calculator-review.md](../_internal/crafting-calculator-review.md).
- Fonts (`Minecraft.otf`, `unifont.otf`) are **not** bundled. The bitmap font
  path reads `ascii.png` from the user's own pack; the DOM font stack falls back
  to the system monospace font when no Minecraft font is installed.

## 7. Checklist before publishing a package

- [ ] `npm run verify:tarballs` passes: every `exports`/`bin` target and copied
      stylesheet is in the tarball (`prepack` builds `dist/` from a clean tree) and
      no `assets/minecraft`, `*.png`, `*.ogg`, `*.jar` leaked.
- [ ] Scoped packages declare `"publishConfig": { "access": "public" }` so a
      free-org publish does not fail with 402 (enforced by `verify:tarballs`).
- [ ] `LICENSE` is present in the tarball (`files` includes it by default).
- [ ] README contains the non-affiliation notice.
- [ ] Any new fixture uses hand-drawn placeholder textures committed under
      `packages/*/test/fixtures/` and documented as original work.
- [ ] `docs/en/legal.md` (this file) is still accurate.
