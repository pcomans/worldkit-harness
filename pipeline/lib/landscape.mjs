// A building can carry a park. Its surfaces use the park materials, but
// their heights and the anchors on them come from the building's frame.
import earcut from "earcut";
import { intersect } from "./booleans.mjs";
import { bounds, boundsOverlap } from "./geometry.mjs";
import { KIND_INDEX, OBJECT_KINDS } from "./object-kinds.mjs";
import { FLAGS } from "./street-objects.mjs";
import { STRUCTURE, isLandmark } from "./structure-models.mjs";
import { round3 } from "./util.mjs";

const materials = { lawn: "area_grass", garden: "area_wood", scrub: "area_scrub", paved: "area_paved" };

export function worldLandscape(key, surfaces, world, base, heading) {
  const plan = (p) => {
    const [x, z] = world(p);
    return [x, -z];
  };
  return surfaces.map((s, i) => {
    const shape = [[s.ring.map(plan)]];
    const height = round3(base + s.height_m);
    const id = key + "/landscape/" + i;
    return {
      id, shape, box: bounds(shape), height, material: materials[s.cover],
      assets: (s.assets ?? []).map((a, j) => ({
        ...a, id: id + "/" + j, at: plan(a.at), heading_deg: (a.heading_deg + heading) % 360,
        height, evidence: s.ev,
      })),
    };
  });
}

export function resolveAsset(ref, structures, trees) {
  const { kind, variant, id, model = 0, scale = 1, at, heading_deg } = ref;
  const catalogue = kind === "structure" ? STRUCTURE : OBJECT_KINDS[KIND_INDEX.get(kind)];
  const variants = kind === "structure" ? structures.filter((v) => !isLandmark(v)) : catalogue?.model && catalogue.variants;
  const index = variants ? variants.findIndex((v) => v.name === variant) : -1;
  if (index < 0) throw Error(`${id}: no ${kind} asset named ${variant}`);
  if (kind === "tree" && !trees.get(variant)?.[model]) throw Error(`${id}: no tree model ${variant}/${model}`);
  // Anchors are inferred, the heading is explicitly authored (unlike a wood's random turn).
  return {
    id, kind, variant, at, heading_deg, scale, kind_index: kind === "structure" ? STRUCTURE.index : KIND_INDEX.get(kind),
    variant_index: index, model_index: model, flags: FLAGS.position_guess | FLAGS.form_guess | (kind === "tree" ? FLAGS.size_guess : 0),
    form_from: ref.evidence, heading_from: "building frame",
    evidence: { position: "guess", height: "building surface", heading: "authored", form: "guess", source: ref.evidence },
  };
}

// Cut across tile boundaries before growing vegetation. A roof belongs to
// the tiles under its planting beds, even far from the landmark origin.
export function surfacePieces(surfaces, rect) {
  const { min_x: w, min_y: s, max_x: e, max_y: n } = rect;
  const clip = [[[[w,s],[e,s],[e,n],[w,n]]]];
  return surfaces.flatMap(({ id, box, shape, height, material }) => {
    if (!boundsOverlap(box, rect)) return [];
    return intersect(shape, clip).map(([ring]) => {
      const indices = earcut(ring.flat()), triangles = [];
      for (let i = 0; i < indices.length; i += 3) triangles.push(indices.slice(i, i + 3));
      return { source_key: id, positions: ring.map(([x, y]) => [x, height, -y]), groups: [{ cover: material, triangles }] };
    });
  });
}
