// The tree species the harness has a model for (docs/CHUNK_FORMAT.md, Trees):
// one variant of the street objects' tree kind per modelled taxon, with
// the study that grows it and the scientific names it answers to. A species name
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

// These species share a growth study. Each has its own measured size range,
// architecture, bark and leaf geometry (studies/street-trees/species.csv).
const streetTrees = [
  ["cherry_plum", "prunus cerasifera"],
  ["japanese_flowering_cherry", "prunus serrulata"],
  ["marina_strawberry_tree", "arbutus 'marina'"],
  ["olive", "olea europaea"],
  ["callery_pear", "pyrus calleryana"],
  ["mayten", "maytenus boaria"],
  ["lemon_bottlebrush", "callistemon citrinus", "melaleuca citrina"],
  ["ginkgo", "ginkgo biloba"],
  ["chinese_elm", "ulmus parvifolia"],
  ["bronze_loquat", "eriobotrya deflexa"],
  ["glossy_privet", "ligustrum lucidum"],
  ["cabbage_tree", "cordyline australis"],
  ["chinese_juniper", "juniperus chinensis"],
  ["karo", "pittosporum crassifolium"],
  ["evergreen_pear", "pyrus kawakamii"],
  ["sweetgum", "liquidambar styraciflua"],
  ["broad_leaved_paperbark", "melaleuca quinquenervia"],
  ["primrose_tree", "lagunaria patersonii"],
  ["peppermint_willow", "agonis flexuosa"],
  ["myoporum", "myoporum laetum"],
  ["jacaranda", "jacaranda mimosifolia"],
  ["bay_laurel", "laurus nobilis"],
  ["red_maple", "acer rubrum"],
  ["mexican_fan_palm", "washingtonia robusta"],
  ["queen_palm", "syagrus romanzoffiana", "syagrus romanzoffianum"],
  ["silver_dollar_gum", "eucalyptus polyanthemos"],
  ["brazilian_pepper", "schinus terebinthifolius"],
  ["weeping_bottlebrush", "callistemon viminalis", "melaleuca viminalis"],
  ["canary_island_date_palm", "phoenix canariensis"],
  ["trident_maple", "acer buergeranum"],
  ["santa_cruz_ironwood", "lyonothamnus floribundus"],
  ["carob", "ceratonia siliqua"],
  ["coast_live_oak", "quercus agrifolia"],
  ["washington_hawthorn", "crataegus phaenopyrum"],
  ["fern_pine", "afrocarpus gracilior", "podocarpus gracilior"],
  ["manuka", "leptospermum scoparium"],
  ["red_ironbark", "eucalyptus sideroxylon"],
  ["strawberry_tree", "arbutus unedo"],
  ["chinese_pistache", "pistacia chinensis"],
  ["brush_cherry", "syzygium paniculatum"],
  ["japanese_maple", "acer palmatum"],
  ["blue_gum", "eucalyptus globulus"],
].map(([variant, ...taxa]) => ({ variant, study: "studies/street-trees", taxa, ...(variant === "chinese_juniper" ? { needles: true } : {}) }));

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
  { variant: "monterey_pine", needles: true, study: "studies/monterey-pine", taxa: ["pinus radiata"] },
  { variant: "monterey_cypress", needles: true, study: "studies/monterey-cypress", taxa: ["cupressus macrocarpa", "hesperocyparis macrocarpa"] },
  ...streetTrees,
].map((a) => Object.freeze({ ...a, taxa: Object.freeze(a.taxa) })));

const BY_TAXON = new Map(TREE_ASSETS.flatMap((a) => a.taxa.map((t) => [t, a])));

/**
 * A scientific name as one rule reads it: its genus, an "x" for a hybrid,
 * and its species epithet, lower case ("platanus x hispanica"), or its
 * genus alone ("prunus") when no epithet follows; null when the text
 * starts with no Latin genus (empty, a common name in lower case, a
 * number). Read: the text before " :: " (an inventory's "Latin :: Common"),
 * an explicitly registered cultivar retained when it identifies the taxon,
 * other quoted cultivars and anything after them dropped, "×" and
 * "X" as the hybrid's x, "spp."/"sp." as no epithet.
 */
export function taxonOf(text) {
  if (typeof text !== "string") return null;
  const name = text.split("::")[0].replace(/[‘’“”"`]/gu, "'").trim().replace(/\s+/gu, " ");
  // A named hybrid can have a cultivar in place of the species epithet.
  // A bare genus must never match all of its species.
  if (name.includes("'") && BY_TAXON.has(name.toLowerCase())) return name.toLowerCase();
  const latin = name.split("'")[0].replace(/×/gu, " x ").trim();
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
