/** How many filters differ from their defaults: the count shown on a Filters button. */
export function countActiveFilters<Filters extends object>(
  filters: Filters,
  defaults: Filters,
): number {
  return (Object.keys(defaults) as (keyof Filters)[]).filter(
    (key) => filters[key] !== defaults[key],
  ).length;
}
