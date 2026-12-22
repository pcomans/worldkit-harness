// The tree species the harness has a model for (docs/CHUNK_FORMAT.md, Trees):
// one variant of the street objects' tree kind per species study in
// studies/, each with the scientific names it answers to. A species name
// is read by one rule (taxonOf) wherever it comes from (a map tag, an
// inventory's record), and a tree whose species is none of these is drawn
// as the kind's `unknown` variant, its name listed.
//
// The names are botany, not places: a species is the same tree wherever it
// stands. A hybrid's name is written with "x" (× read as x), a cultivar
// ('Little Gem') or a variety (var., subsp.) is the species it belongs to,
// and a synonym in use for the same plant is listed beside the accepted
// name (Platanus × acerifolia for P. × hispanica; Eucalyptus ficifolia for
// Corymbia ficifolia; Ficus nitida, F. retusa and F. microcarpa for the
// laurel fig sold under all three).

export const TREE_ASSETS = Object.freeze([
  { variant: "london_plane", study: "studies/london-plane", taxa: ["platanus x hispanica", "platanus x acerifolia", "platanus hispanica", "platanus acerifolia"] },
  { variant: "indian_laurel_fig", study: "studies/indian-laurel-fig", taxa: ["ficus microcarpa", "ficus nitida", "ficus retusa"] },
  { variant: "new_zealand_christmas_tree", study: "studies/new-zealand-christmas-tree", taxa: ["metrosideros excelsa"] },
  { variant: "brisbane_box", study: "studies/brisbane-box", taxa: ["lophostemon confertus"] },
  { variant: "red_flowering_gum", study: "studies/red-flowering-gum", taxa: ["corymbia ficifolia", "eucalyptus ficifolia"] },
  { variant: "victorian_box", study: "studies/victorian-box", taxa: ["pittosporum undulatum"] },
  { variant: "southern_magnolia", study: "studies/southern-magnolia", taxa: ["magnolia grandiflora"] },
  { variant: "swamp_myrtle", study: "studies/swamp-myrtle", taxa: ["tristaniopsis laurina"] },
  { variant: "blackwood_acacia", study: "studies/blackwood-acacia", taxa: ["acacia melanoxylon"] },
  { variant: "monterey_pine", study: "studies/monterey-pine", taxa: ["pinus radiata"] },
].map((a) => Object.freeze({ ...a, taxa: Object.freeze(a.taxa) })));

const BY_TAXON = new Map(TREE_ASSETS.flatMap((a) => a.taxa.map((t) => [t, a])));

/**
 * A scientific name as one rule reads it: its genus, an "x" for a hybrid,
 * and its species epithet, lower case ("platanus x hispanica"), or its
 * genus alone ("prunus") when no epithet follows; null when the text
 * starts with no Latin genus (empty, a common name in lower case, a
 * number). Read: the text before " :: " (an inventory's "Latin :: Common"),
 * a cultivar in quotes of any kind and anything after it dropped, "×" and
 * "X" as the hybrid's x, "spp."/"sp." as no epithet.
 */
export function taxonOf(text) {
  if (typeof text !== "string") return null;
  const latin = text.split("::")[0].replace(/[‘’“”"`]/gu, "'").split("'")[0].replace(/×/gu, " x ").trim();
  const words = latin.split(/\s+/u).filter(Boolean);
  if (!words.length || !/^[A-Za-z][a-z]+$/u.test(words[0])) return null;
  const genus = words[0].toLowerCase();
  let k = 1;
  const hybrid = words[k]?.toLowerCase() === "x";
  if (hybrid) k += 1;
  const epithet = words[k]?.toLowerCase();
  if (!epithet || !/^[a-z][a-z-]+$/u.test(epithet) || ["spp", "sp", "species", "var", "subsp", "cv"].includes(epithet.replace(/\.$/u, ""))) return genus;
  return `${genus}${hybrid ? " x" : ""} ${epithet}`;
}

/** The asset (TREE_ASSETS entry) of a scientific name as taxonOf reads it, or null. */
export const assetOfTaxon = (taxon) => (taxon == null ? null : BY_TAXON.get(taxon) ?? null);
