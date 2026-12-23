// The made-up looks of the world place's look buildings (world-place.mjs,
// LOOK_WAYS): w300 one look; w310 its outline, podium and tower; w320 a
// look with a part the build will not draw (its parts refused); w330 one
// look, hard against w310; w370 in parts (podium and tower); w380 one look,
// hard against the hero w200. memberPart: a part of a look for a member ring.

import { fitRecord } from "../../pipeline/lib/look-facade.mjs";
import { answers, look, zoned } from "./look-outlines.mjs";
import { LOOK_RINGS } from "./world-place.mjs";

const one = (id) => ({ pick: [id] });
export const CURTAIN = { window_arrangement: zoned("curtain_wall"), window_shape: one("full_height"), roofline: one("plain_parapet"), wall_material: { base: one("glass"), body: one("glass"), top: one("same_as_body") }, wall_colour: { base: one("charcoal"), body: one("charcoal"), top: one("same_as_body") } };
const fitOf = (key) => fitRecord(LOOK_RINGS[key]);
export const memberPart = (id, covers, overrides = {}) => ({ id, covers, fit: { outline: fitOf(covers).outline, stands_on: "ground" }, seen_faces: [], answers: answers(structuredClone(overrides)) });
// A single look for a building of LOOK_RINGS, its street face seen; side walls with some windows (so a party wall shows as one).
export const lookOf = (key) => look({ mapId: key, fit: fitOf(key), overrides: { side_walls: one("some_windows") } });
export function lookSet() {
  const w300 = look({ mapId: "w300", fit: fitOf("w300") });
  const w310 = look({ mapId: "w310", fit: fitOf("w310"), seen: [] });
  w310.parts.push(memberPart("podium", "w311"), memberPart("tower", "w312", CURTAIN));
  const w320 = look({ mapId: "w320", fit: fitOf("w320"), seen: [] });
  w320.parts.push(memberPart("inner", "w321", CURTAIN));
  const w370 = look({ mapId: "w370", fit: fitOf("w370"), seen: [] });
  w370.parts.push(memberPart("podium", "w371"), memberPart("tower", "w372", CURTAIN));
  return { w300, w310, w320, w330: lookOf("w330"), w370, w380: lookOf("w380") };
}
