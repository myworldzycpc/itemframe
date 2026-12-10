/**
 * `itemframe/render` — icons without the rest of the library.
 *
 * A wiki page that only needs item icons should not download the inventory,
 * recipes or presets. This subpath is a stable alias for the render package so
 * hosts can depend on the umbrella name without pulling the umbrella graph.
 */

export * from '@itemframe/render';
