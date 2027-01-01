// What the storefronts of a finished world sell, by the rules of now (update-world.mjs).
//
// What stands in a shop's window comes from the map's tags alone.
// All else is of then: where a shop is and how wide takes a fit to walls and
// ground, and so does a business the map or the rules of now have more. A
// storefront's style, floors and finish are not read again either: they were
// chosen with the walls that stand around and above it. That takes a build.

import { tenantsIn } from "./businesses.mjs";
import { openRing } from "./building-file.mjs";

/** facade -> { facade: the same with the goods of now, gone: the names of its
 * businesses that the map and rules of now do not have there, which keep theirs }.
 * layers: passages.mjs readAsDrawn. */
export function shopsOfNow(mapFeatures, layers) {
  const tenants = tenantsIn(mapFeatures, layers), named = ({ name, seed }) => JSON.stringify([name, seed]);
  const buildings = new Map(layers.ruled.map(({ feature }) => [feature.source_key, feature]));
  return (facade) => {
    const building = buildings.get(facade.key);
    if (!building) throw new Error(`${facade.key} has a storefront, and the map of now no building: that needs a build`);
    const { tags, area: [[outline, ...courts]] } = building, gone = [];
    const now = new Map(tenants(openRing(outline), facade.key, tags, courts.map(openRing)).map(({ tenant }) => [named(tenant), tenant]));
    const refit = (place) => {
      const tenant = now.get(named(place.tenant));
      if (!tenant) gone.push(place.tenant.name);
      return { ...place, tenant: tenant ?? place.tenant };
    };
    const volumes = facade.volumes.map((v) => ({ ...v, fronts: v.fronts.map((f) => ({ ...f, shops: f.shops.map(refit), suites: f.suites.map(refit) })) }));
    return { facade: { ...facade, volumes }, gone };
  };
}
