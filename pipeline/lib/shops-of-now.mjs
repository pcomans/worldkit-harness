// What the storefronts of a finished world sell and are faced with, by the rules of now (update-world.mjs).
//
// What stands in a shop's window comes from the map's tags alone, and the finish
// from the building's, or from its look where its described walls go on above.
// Below walls that no look of now describes the finish stays: it matches them.
// All else is of then: where a shop is and how wide takes a fit to walls and
// ground, and so does a business the map or the rules of now have more. A
// storefront's style and floors are not read again either. That takes a build.

import { shopBaseOf } from "../steps/shape-buildings.mjs";
import { tenantsIn } from "./businesses.mjs";
import { openRing } from "./building-file.mjs";
import { facadeFinish } from "./runtime-buildings.mjs";

/** (facade, look) -> { facade: the same with the goods and finish of now, gone:
 * the names of its businesses that the map and rules of now do not have there, which keep theirs }.
 * look: that of the walls above it, null where none of now describes them, undefined
 * where the storefront is the whole building. layers: passages.mjs readAsDrawn. */
export function shopsOfNow(mapFeatures, layers) {
  const tenants = tenantsIn(mapFeatures, layers), named = ({ name, seed }) => JSON.stringify([name, seed]);
  const buildings = new Map(layers.ruled.map(({ feature }) => [feature.source_key, feature]));
  return (facade, look) => {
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
    return { facade: { ...facade, volumes, finish: look === null ? facade.finish : facadeFinish(tags, look && shopBaseOf(look)) }, gone };
  };
}
