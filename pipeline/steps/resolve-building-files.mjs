import { readFileSync } from "node:fs";
import { fitCheck, openRing, readBuildingFile } from "../lib/building-file.mjs";
import { readLook } from "../lib/look-file.mjs";
import { readMemberFile } from "../lib/member-file.mjs";
import { classify } from "../lib/classify.mjs";
import { centroid } from "../lib/geometry.mjs";
import { pierUnder } from "../lib/pier-decks.mjs";
import { mappedSupport } from "../lib/piers.mjs";
import { compareSourceKeys } from "../lib/util.mjs";
import { squareOfPoints } from "../lib/world-tree.mjs";

/** Read the building files, and refuse those that do not fit the map. */
export function resolveBuildingFiles({
  readRecord = (path) => JSON.parse(readFileSync(path, "utf8")),
  site: { projection, mapFeatures, piers, elsewhere },
  world: { tree },
  layers: { partsNotDrawn, overlaps, ruledBuildings, replaced, allBuildings, openingsPlanned },
}) {
  // The building files (docs/BUILDINGS.md, In the build): each read,
  // validated and fitted against the map's outline now, its members (the
  // parts rule a hosts in it) and what it stands on (the map's pier holding
  // its outline's centroid, else the ground); a file that does not fit, or
  // for a building the build does not draw from the map, stops the build here,
  // before the ground is solved, naming every one and what changed (the
  // owner's choice: failing first; there is no fallback to the map's box).
  // A file's building gets no box and no bands, its parts are not drawn; its
  // solids are drawn instead (below), its outline still masked in the ground
  // as the map has it.
  // A look (docs/LOOKS.md; wiring step W1) is read here too, and refused as
  // a building file is (the same rules, every refusal listed, the build
  // stopped); its building file is generated below, from the build's own
  // shapes once the boxes are measured, and drawn as a building file is.
  // A member file (docs/FAMILIES.md) is read and refused the same way; its
  // family generates its building file once the boxes are measured, and it
  // is drawn as a unique hero's is (a family hero).
  const fileBuildings = new Map(); // map key -> { key, folder, raw, building, fit, square, footprint, drawn } (a look's: look, ring, stands_on; a member's: member, ring, stands_on; raw, building, fit once generated)
  const lookKeys = Object.keys(tree?.lookFiles ?? {});
  const memberKeys = Object.keys(tree?.memberFiles ?? {});
  {
    const failures = [];
    const mapped = new Map(ruledBuildings.map((b) => [b.feature.source_key, b]));
    const drawnKeys = new Set(allBuildings.map((b) => b.feature.source_key));
    const supportOf = mappedSupport(mapFeatures);
    const inputs = [...Object.entries(tree?.buildingFiles ?? {}).map(([key, path]) => [key, path, null]), ...lookKeys.map((key) => [key, tree.lookFiles[key], "look"]), ...memberKeys.map((key) => [key, tree.memberFiles[key], "member"])];
    for (const [key, path, kind] of inputs.sort(([a], [b]) => compareSourceKeys(a, b))) {
      const isLook = kind === "look";
      const isMember = kind === "member";
      const folder = tree.buildingFolders.get(key).folder;
      let raw = null;
      let building = null;
      let look = null;
      let answers = null; // the look's picks for its outline, which a building near it may borrow (inferred-look.mjs)
      let member = null;
      if (isMember) {
        // A member refused (unreadable, an unknown family or version, a
        // config its family refuses) is listed with the rest, by its file.
        try {
          member = readMemberFile(readRecord(path), `${folder}/member.json`);
        } catch (error) {
          failures.push(error instanceof SyntaxError ? `${folder}/member.json: not JSON: ${error.message}` : error.message);
          continue;
        }
        if (member.key.map_id !== key) {
          failures.push(`${folder}/member.json: it is the member file of ${member.key.map_id}, in the folder of ${key} (a building's folder is named by its map key)`);
          continue;
        }
      } else if (isLook) {
        // A look refused (unreadable, retired version, a placeholder model or
        // run record, an unknown pick) is listed with the rest, by its file.
        try {
          const written = readRecord(path);
          look = readLook(written, `${folder}/look.json`);
          answers = written.parts.find((p) => p.covers === "outline").answers;
        } catch (error) {
          failures.push(error instanceof SyntaxError ? `${folder}/look.json: not JSON: ${error.message}` : error.message);
          continue;
        }
        if (look.key.map_id !== key) {
          failures.push(`${folder}/look.json: it is the look of ${look.key.map_id}, in the folder of ${key} (a building's folder is named by its map key)`);
          continue;
        }
      } else {
        raw = readRecord(path);
        building = readBuildingFile(raw, `${folder}/building.json`);
        if (building.key.map_id !== key) throw new Error(`${folder}/building.json: it is the building file of ${building.key.map_id}, in the folder of ${key} (a building file's folder is named by its building's map key)`);
      }
      const what = isLook ? "its look" : isMember ? "its member file" : "its building file";
      const b = mapped.get(key);
      if (!b) {
        const inMap = mapFeatures.find((f) => f.source_key === key && f.area && classify(f)?.kind === "building");
        if (inMap && elsewhere(inMap)) continue;
        failures.push(inMap
          ? `${key} (${folder}): ${key} is in the map, but not this place's: its outline's centroid lies outside the place's land (place.json clip_polygon and its piers), so the build draws nothing of it: move the file to the place that holds it, or remove it`
          : `${key} (${folder}): the map has no building ${key} in the place now: ${isLook ? "the look" : isMember ? "the member file" : "the building file"} is stale (the building is gone, or its key changed)`);
        continue;
      }
      // Rule b (docs/SHAPES.md, Buildings): where it overlaps a larger outline
      // it would be drawn less that one; a file draws its building whole, so
      // the overlap is refused, never drawn through the other.
      const larger = overlaps.clips.filter((c) => c.small === key).map((c) => `${c.large} (${c.area_m2} m² of its ${c.small_m2} m²)`);
      if (larger.length) {
        failures.push(`${key} (${folder}): it overlaps the larger building ${larger.join(", ")}, so rule b draws it less that one, and ${isLook ? "a look dresses" : isMember ? "a family draws" : "a building file draws"} its building whole: give the larger building the ${isLook ? "look" : "file"}, or decide the map's overlap (its outlines) first`);
        continue;
      }
      if (!drawnKeys.has(key)) {
        failures.push(`${key} (${folder}): the build does not draw ${key} from the map (${replaced.buildings.has(key) ? "a piece replaces it" : "its ground is water: todo.json buildings_over_water"}), so ${what} has nothing to replace`);
        continue;
      }
      const mappedArea = mapFeatures.find((f) => f.source_key === key).area;
      // Both file types record inner rings. fitCheck rejects missing or changed courts.
      if (mappedArea.length !== 1) {
        failures.push(`${key} (${folder}): its outline in the map is ${mappedArea.length} polygon${mappedArea.length === 1 ? "" : "s"} with ${mappedArea.reduce((n, p) => n + p.length - 1, 0)} holes: ${isLook ? "a look" : isMember ? "a member file" : "a building file"} is fitted to one polygon`);
        continue;
      }
      const ring = openRing(mappedArea[0][0]);
      const courtyards = mappedArea[0].slice(1).map(openRing);
      const middle = centroid(b.footprint);
      const support = supportOf(b.footprint);
      if (support.error) {
        failures.push(`${key} (${folder}): ${support.error}`);
        continue;
      }
      const members = [...partsNotDrawn].filter(([, p]) => p.host === key).map(([k]) => k).sort(compareSourceKeys);
      // A look's part for a member the build does not host in this building
      // (another building's part, or none): refused by name (W1 review R2).
      if (isLook) {
        if (courtyards.length && members.length) {
          failures.push(`${key} (${folder}): a courtyard with building parts is not supported`);
          continue;
        }
        const strays = look.parts.filter((p) => p.covers !== "outline" && !members.includes(p.covers));
        if (strays.length) {
          failures.push(...strays.map((p) => `${key} (${folder}): the look's part ${p.id} covers ${p.covers}, which the build does not host in ${key} (its members: ${members.join(", ") || "none"})`));
          continue;
        }
      }
      // A look's fit record against the map's ring (its parts' against their members' when it is generated).
      const fit = fitCheck(isLook ? { key: look.key, fit: { ...look.fit, members } } : isMember ? member : building, { map_id: key, snapshot: "unknown", outline: ring, courtyards, members, stands_on: support.stands_on });
      if (!fit.fits) {
        failures.push(...fit.failures.map((f) => `${f} (${folder}/${kind ?? "building"}.json)`));
        continue;
      }
      if (!isLook && !isMember) {
        const deck = pierUnder(b.footprint, piers.decks);
        if (deck && Math.abs(building.fit.base.elevation_m - deck.top) > 0.001) {
          console.warn(`${key}: authored base ${building.fit.base.elevation_m} m differs from ${deck.key} deck ${deck.top} m`);
        }
      }
      // Only an unpartitioned look can sit on the map's cut lower storeys.
      if (isLook && openingsPlanned.has(key) && (members.length || b.footprint[0].length !== 1)) {
        failures.push(`${key} (${folder}): the building passage${openingsPlanned.get(key).length > 1 ? "s" : ""} ${[...new Set(openingsPlanned.get(key).map((p) => p.way))].join(", ")} ${openingsPlanned.get(key).length > 1 ? "are" : "is"} drawn through it, which ${what} cannot open (NOT YET BUILT): it would stand across the way`);
        continue;
      }
      fileBuildings.set(key, { key, folder, raw, building, fit, members, middle, footprint: b.footprint, drawn: b.drawn, square: squareOfPoints(projection, b.feature.area.flatMap(poly=>poly[0])), ...(isLook ? { look, answers, ring, stands_on: support.stands_on, tags: b.feature.tags } : {}), ...(isMember ? { member, ring, stands_on: support.stands_on, tags: b.feature.tags } : {}) });
    }
    if (failures.length) throw new Error(`the building files ${lookKeys.length || memberKeys.length ? `and ${[lookKeys.length ? "looks" : null, memberKeys.length ? "member files" : null].filter(Boolean).join(" and ")} (docs/BUILDINGS.md${lookKeys.length ? ", docs/LOOKS.md" : ""}${memberKeys.length ? ", docs/FAMILIES.md" : ""}) do not fit the map or are refused` : "(docs/BUILDINGS.md) do not fit the map"}; no building is drawn from its map box in their place:\n  ${failures.join("\n  ")}`);
  }

  return { fileBuildings };
}
