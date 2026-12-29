// Establishments are observations. Their interiors, palettes and lettering
// are guesses. Only select reusable shop fittings here, never a named model.
import { createHash } from "node:crypto";
import { area, centroid, lineCrossings, pointInMultiPolygon, pointInRing } from "./geometry.mjs";
import { BoxIndex, boxOf, grow, lerp, nearestOn } from "./way-geometry.mjs";

export const seedOf = (text) => createHash("sha256").update(text).digest().readUInt16LE();

// First a focal display, then adjacent fixtures. The player distributes
// these among the windows that actually fit, at the chosen level of detail.
const recipes = new Map();
const fixtures = new Set();
const families = new Set();
function recipe(family, displays, values) {
  families.add(family);
  const stock = displays.split(" ");
  for (const part of stock) fixtures.add(part);
  for (const value of values.split(" ")) {
    if (recipes.has(value)) throw Error("duplicate business recipe " + value);
    recipes.set(value, { family, stock });
  }
}
recipe("restaurant", "restaurant0 restaurant1", "restaurant food_court bistro diner");
recipe("restaurant", "pizza restaurant1 restaurant0", "pizza");
recipe("restaurant", "thai restaurant0 restaurant1", "thai");
recipe("restaurant", "indian restaurant1 restaurant0", "indian curry pakistani bangladeshi bengali nepalese sri_lankan");
recipe("restaurant", "dim_sum banquet restaurant1", "dim_sum dumpling dumplings");
recipe("restaurant", "dim_sum banquet restaurant0 restaurant1", "chinese cantonese sichuan szechuan");
recipe("restaurant", "tacos restaurant0 restaurant1", "mexican taco tacos burrito tex-mex salvadoran");
recipe("restaurant", "burgers pickup restaurant0", "burger burgers hamburger");
recipe("restaurant", "pasta restaurant1 restaurant0", "italian pasta");
recipe("restaurant", "sandwich pickup restaurant1", "sandwich sandwiches bagel hot_dog falafel");
recipe("restaurant", "spit salad pickup", "kebab doner shawarma gyros");
recipe("restaurant", "salad pickup produce", "salad salad_bar");
const breakfast = [
  "breakfast", "brunch", "pancake", "pancakes", "diner_food",
  "crepe", "crepes", "crêpe", "crêpes", "creperie", "crêperie",
];
recipe("restaurant", "brunch pastries", breakfast.join(" "));
recipe("restaurant", "wok pickup", "wok");
recipe("restaurant", "simmer banquet", "hotpot hot_pot shabu-shabu shabu_shabu");
recipe("restaurant", "banchan grill noodles", "korean korean_bbq");
recipe("restaurant", "banquet restaurant0 restaurant1", "french mediterranean american greek spanish");
recipe("restaurant", "noodles restaurant0 restaurant1", "noodle noodles ramen vietnamese japanese asian pho");
recipe("restaurant", "sushi restaurant1 restaurant0", "sushi");
recipe("restaurant", "orders", "fast_food takeaway");
recipe("bar", "bar0 bar1 bottles", "bar cocktail_bar cocktails");
recipe("bar", "pumps bar1 bottles", "pub biergarten taproom brewpub");
recipe("bar", "nightlife flyers", "nightclub discotheque");
recipe("bar", "billiards bar1 bottles", "billiards pool snooker");
recipe("cafe", "cafe0 cafe1 bakery1", "cafe");
recipe("cafe", "espresso cafe1 pastries", "coffee coffee_shop espresso");
recipe("cafe", "scoops pastries cafe1", "ice_cream frozen_yogurt gelato");
recipe("cafe", "bubble_tea cafe1", "bubble_tea boba");
recipe("cafe", "juice cafe1", "juice juice_bar fruit_juice smoothie smoothies");
recipe("cafe", "pastries cafe1 bakery0", "donut donuts cake pastry");
recipe("cafe", "tea cafe1", "tea tea_house");
recipe("bakery", "bakery0 pastries bakery1", "bakery bread");
recipe("grocery", "checkout grocery1 grocery0", "supermarket wholesale hypermarket");
recipe("grocery", "coldcase grocery0 grocery1 checkout", "convenience convenience_store minimarket fuel");
recipe("grocery", "grocery0 grocery1", "general food frozen_food health_food organic grocery");
recipe("grocery", "produce grocery1 grocery0", "greengrocer vegetables fruit farm market");
recipe("grocery", "fresh grocery0", "butcher seafood fishmonger meat");
recipe("bar", "bottles bar1 grocery1", "alcohol wine beverage beverages brewery winery");
recipe("clothing", "clothing0 clothing1 accessories", "clothes boutique fashion");
recipe("clothing", "shoes accessories clothing1", "shoes sports outdoor shoe_repair sport shoemaker");
recipe("clothing", "jewels accessories", "jewelry jewellery watches goldsmith jeweller fashion_accessories");
recipe("shop", "books shop1", "books comics");
recipe("shop", "flowers plants", "florist garden_centre garden plants");
recipe("shop", "accessories shop1 books", "anime variety_store");
recipe("shop", "postcards accessories books toys", "gift souvenirs souvenir");
recipe("shop", "curio books plants", "psychic esoteric astrology new_age");
recipe("shop", "phones accessories reception", "mobile_phone electronics telecommunication hifi");
recipe("shop", "computers phones workbench", "computer electronics_repair computer_repair");
recipe("shop", "gallery pottery plants", "art gallery frame framing artwork");
recipe("shop", "pottery gallery plants", "craft pottery ceramics kitchenware houseware interior_decoration");
recipe("shop", "sofa plants gallery", "furniture antiques upholsterer");
recipe("shop", "records books", "music video vinyl");
recipe("shop", "bicycle workbench", "bicycle bicycle_repair bicycle_rental bicycle_store");
recipe("shop", "pet plants", "pet pet_grooming animal_feed");
recipe(
  "shop",
  "workbench shop0",
  "hardware doityourself locksmith repair vacuum_cleaner electronics_service power_tools electrician glaziery plumber trade tool_hire",
);
recipe("shop", "shop0 shop1", "retail");
recipe("bank", "bank1 bank0", "bank credit_union");
recipe("bank", "bank1 booth", "bureau_de_change money_transfer money_lender");
recipe("office", "reception bank1", "office insurance employment_agency");
recipe("office", "clinic waiting reception", "dentist orthodontist dentistry orthodontics");
recipe(
  "office",
  "waiting reception plants",
  "clinic doctors doctor hospital laboratory nurse audiologist midwife health_centre blood_donation urgent_care",
);
recipe("office", "vet waiting pet", "veterinary veterinarian animal_hospital");
recipe(
  "office",
  "rehab waiting yoga",
  "physiotherapist physiotherapy physical_therapy acupuncture chiropractor chiropractic rehabilitation occupational_therapist massage_therapy",
);
recipe(
  "office",
  "consult plants waiting",
  "psychologist alternative psychotherapist counselling psychiatry psychotherapy psychology speech_therapist podiatrist traditional_chinese_medicine",
);
recipe("office", "lodging reception plants", "hotel hostel guest_house motel apartment serviced_apartments");
recipe("office", "mail reception", "post_office postal_annex");
recipe(
  "office",
  "desks reception plants",
  "company engineer tax_advisor financial financial_advisor financial_adviser it accountant research government association administrative insurance_agent school_office newspaper_office consulting",
);
recipe("hairdresser", "hairdresser0 hairdresser1", "hairdresser barber");
recipe("hairdresser", "nails hairdresser1", "nail_salon nails");
recipe("hairdresser", "salon plants hairdresser1", "beauty");
recipe("laundry", "laundry0 laundry1", "laundry");
recipe("laundry", "clothing1 checkout", "dry_cleaning laundry_service");
recipe("pharmacy", "pharmacy0 pharmacy1", "pharmacy chemist medical_supply drugstore");
recipe("pharmacy", "tea pharmacy1", "herbalist herbs");
recipe("pharmacy", "glasses reception", "optician hearing_aids optometrist");
recipe("gym", "gym0 gym1", "fitness_centre fitness_station gym sports_centre");

recipe("restaurant", "catch banquet restaurant0", "fish_and_chips fish seafood_dining shellfish oyster poke");
recipe("restaurant", "grill banquet restaurant1", "barbecue bbq steak_house steakhouse steak grill bbq_grill");
recipe("restaurant", "rotisserie pickup restaurant0", "chicken fried_chicken poultry rotisserie");
recipe("grocery", "cheese fresh grocery1", "cheese dairy deli delicatessen charcuterie");
recipe("grocery", "grocery0 grocery1", "kiosk food_store");
recipe("shop", "sweets pastries", "chocolate confectionery sweets candy");
recipe("shop", "paper books", "stationery newsagent copyshop printing print reprographics newspaper bookbinder");
recipe("shop", "guitar records", "musical_instrument musical_instruments instrument_maker luthier music_school");
recipe("shop", "toys accessories books", "toys baby_goods model games game toy_store hobby");
recipe(
  "shop",
  "motors workbench",
  "car_repair car_parts motorcycle motorcycle_repair tyres tires tyre tyre_repair car_service",
);
recipe("shop", "motors reception desks", "car used_car car_rental vehicle_rental truck_rental car_dealer");
recipe("shop", "storage mail", "storage_rental self_storage storage moving_company removal_company");
recipe("shop", "herbal plants", "cannabis cannabis_dispensary marijuana cbd");
recipe("shop", "humidor accessories", "tobacco cigar cigars e-cigarette e_cigarette vape");
recipe("shop", "paint workbench", "paint painter decorating wallpaper paint_shop");
recipe(
  "shop",
  "kitchen pottery plants",
  "kitchen kitchen_studio cabinet_maker carpenter appliance appliances bathroom_furnishing",
);
recipe("shop", "linens plants sofa", "bed beds mattress mattresses bedding linen");
recipe("shop", "rolls bolts cutting", "fabric fabrics textile textiles sewing haberdashery upholstery");
recipe("shop", "bolts rolls", "wool yarn needlework");
recipe("shop", "rolls", "carpet carpets flooring curtain curtains curtain_store");
recipe("shop", "arcade billiards", "amusement_arcade video_games arcade bowling_alley casino games_room");
recipe("shop", "gallery pottery", "arts_centre studio_art");
recipe("clothing", "luggage accessories shoes", "bag bags luggage leather leather_goods leatherworker");
recipe(
  "clothing",
  "tailor clothing1 accessories",
  "tailor dressmaker sewing_service alterations wedding bridal suits formal_wear",
);
recipe("clothing", "tailor clothing0 shoes accessories", "department_store mall");
recipe("hairdresser", "tattoo gallery", "tattoo tattooist piercing body_piercing");
recipe("hairdresser", "beauty salon", "beauty_supply hairdresser_supply");
recipe("hairdresser", "beauty checkout", "cosmetics perfumery perfume");
recipe("hairdresser", "spa plants salon", "massage spa tanning beauty_spa wellness sauna");
recipe("gym", "yoga plants", "yoga pilates dance ballet dance_school");
recipe("office", "cinema reception", "cinema");
recipe("office", "playbills booth flyers", "theatre theater concert_hall performing_arts");
recipe("office", "flyers reception", "events_venue");
recipe("office", "curio booth books", "escape_game");
recipe("office", "exhibit gallery booth", "museum");
recipe("shop", "camera gallery phones", "camera");
recipe(
  "office",
  "portraits gallery reception",
  "photographer photographic_laboratory photography photo photographer_studio",
);
recipe("shop", "press paper books", "printer printmaker letterpress");
recipe("office", "session flyers", "recording_studio music_studio");
recipe("office", "drafts desks gallery", "architect interior_design graphic_design");
recipe("office", "archive desks reception", "lawyer notary lawyer_office");
recipe("office", "shared desks plants", "coworking coworking_space");
recipe(
  "office",
  "classroom books desks",
  "educational_institution language_school driving_school prep_school tutoring",
);
recipe("office", "playroom books toys", "childcare kindergarten daycare");
recipe("gym", "sparring yoga gym0", "dojo martial_arts judo boxing karate taekwondo jiu-jitsu kickboxing");
recipe("office", "booth postcards listings", "ticket ticket_office guide");
recipe("grocery", "produce fresh grocery0", "marketplace");
recipe("office", "listings desks reception", "estate_agent real_estate real_estate_agent travel_agency travel_agent");
recipe("office", "reception plants", "funeral_directors funeral_hall security");
recipe("office", "listings desks", "property_management");

// The trade and what is for sale are separate observations. A pawn
// window can hold several unrelated valuables. A second-hand bookshop
// has the same reason to show books as a shop selling new editions.
recipe("shop", "clothing1 books lamps sofa", "second_hand charity thrift thrift_store");
recipe("shop", "editions books records", "collector collectibles collectables");
recipe("shop", "jewels guitar camera phones", "pawnbroker pawn_shop pawn");
recipe("shop", "jewels workbench", "watchmaker watch_repair clockmaker gold_buyer coins");
recipe("shop", "accessories beauty", "erotic adult");
recipe("shop", "pottery accessories plants", "candles candle");
recipe("shop", "lamps pottery sofa", "lighting lighting_store lamps");
recipe("shop", "pottery kitchen lamps", "household household_goods home_goods");
recipe("shop", "pottery gallery books", "handicraft handicrafts artisan atelier");
recipe("shop", "curio books", "magician magic");
recipe("shop", "books curio", "religion religious");
recipe("shop", "paper checkout", "lottery lottery_agent bookmaker");
recipe("shop", "paper accessories toys", "party party_supplies party_store");
recipe("shop", "paint paper gallery", "art_supplies art_materials");
recipe("shop", "press gallery paper", "signmaker sign_painter screenprinting print_shop");
recipe("shop", "paper phones", "printer_ink ink");
recipe("shop", "camera workbench", "camera_repair");
recipe("shop", "phones workbench", "phone mobile_phone_repair radiotechnics");
recipe("shop", "records books", "records record_store");
recipe("shop", "rolls gallery", "window_blind blinds");
recipe("shop", "rolls bolts", "embroidery embroiderer");
recipe("shop", "gallery rolls", "interior_decorator");
recipe("shop", "glasses accessories", "sunglasses");
recipe("shop", "plants flowers", "gardener houseplant plant hydroponics");
recipe("shop", "kitchen workbench", "woodworking doors windows window_construction");
recipe("shop", "kitchen pottery", "restaurant_supplies catering_equipment");
recipe("shop", "workbench rolls", "floorer tiler tiles carpet_layer");
recipe(
  "shop",
  "workbench shop0",
  "builder building_materials metal_construction stonemason roofer sawmill blacksmith plasterer insulation fence_maker hvac electrical electric_motor key_cutter plumbers tools",
);
recipe("shop", "workbench accessories", "fishing fishing_supplies fishing_tackle marine_supplies");
recipe("shop", "storage mail", "shipping freight mailing_company");
recipe("shop", "arcade billiards", "amusement_centre");
recipe("shop", "pickup orders", "caterer catering");
recipe("office", "reception desks", "rental cleaning carpet_cleaner carpet_cleaning");
recipe("office", "listings desks", "apartments_leasing");
recipe("office", "desks reception", "marketing");
recipe("office", "waiting reception", "dental_technician");
recipe("pharmacy", "pharmacy0 pharmacy1", "nutrition_supplements dietary_supplements supplements vitamins");
recipe("hairdresser", "beauty checkout", "soap wigs");
recipe("clothing", "shoes accessories clothing1", "footwear skate sports_gear");
recipe("grocery", "bottles grocery0", "water water_refill");
recipe("grocery", "tea grocery1", "spices spice honey");
recipe("bar", "bottles grocery1", "distillery");

const active = (v) =>
  !!v &&
  !/^(?:disused|abandoned|vacant|proposed|construction):/u.test(v) &&
  !["no", "vacant", "empty", "closed", "abandoned", "disused", "construction", "proposed"].includes(v);
const food = new Set(["cafe", "restaurant", "food_court", "fast_food", "bar", "pub", "ice_cream"]);
const listed = new Set([
  ...food,
  "biergarten",
  "nightclub",
  "bank",
  "bureau_de_change",
  "money_transfer",
  "pharmacy",
  "clinic",
  "doctors",
  "dentist",
  "veterinary",
  "post_office",
  "car_rental",
  "bicycle_rental",
  "hospital",
  "cinema",
  "theatre",
  "events_venue",
  "casino",
  "fuel",
  "arts_centre",
  "music_school",
  "dance_school",
  "concert_hall",
  "language_school",
  "driving_school",
  "prep_school",
  "childcare",
  "kindergarten",
  "dojo",
  "coworking_space",
]);
const tokens = (v) =>
  v
    ?.toLowerCase()
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean) ?? [];
const choose = (v) => tokens(v).find((t) => recipes.has(t));
export function business(t) {
  if (["disused", "abandoned", "construction", "vacant", "proposed"].some((k) => t[k] === "yes")) return false;
  // A station can sit under a mapped roof or even inside a footprint.
  // Only a rental shop should occupy a window and get its own entrance.
  const outdoor = t.location === "outdoor" || t.outdoor === "yes" || t.indoor === "no";
  if (
    t.amenity === "bicycle_rental" &&
    !active(t.shop) &&
    t.bicycle_rental !== "shop" &&
    (t.network || ["docking_station", "dropoff_point", "parking_position"].includes(t.bicycle_rental))
  )
    return false;
  if (outdoor && !active(t.shop) && !active(t.office) && !active(t.craft) && !active(t.healthcare)) return false;
  return (
    active(t.shop) ||
    active(t.office) ||
    active(t.craft) ||
    active(t.healthcare) ||
    listed.has(t.amenity) ||
    (t.amenity === "studio" && !!studio(t)) ||
    (t.amenity === "marketplace" && (t.indoor === "yes" || t.location === "indoor" || active(t.building))) ||
    (t.tourism === "museum" && t.museum !== "open_air") ||
    ["hotel", "hostel", "guest_house", "motel", "apartment", "serviced_apartments", "gallery"].includes(t.tourism) ||
    [
      "fitness_centre",
      "sports_centre",
      "dance",
      "spa",
      "sauna",
      "yoga",
      "amusement_arcade",
      "bowling_alley",
      "billiards",
      "escape_game",
    ].includes(t.leisure)
  );
}
// A missing level usually means a street business. A room or unreadable
// floor reference belongs in the lobby directory until we know better.
// For multi-level businesses prefer the floor closest to the street.
function accessLevel(t) {
  if (!t.level) {
    if (t.location === "underground") return -1;
    if (["0", "g", "ground", "ground floor"].includes(t["addr:floor"]?.trim().toLowerCase())) return 0;
    // Unit numbers are not floor numbers. Suite evidence puts an office
    // on the directory without guessing a floor from an address.
    const suite =
      t["addr:suite"] ||
      (t["addr:unit"] && (t.office || t.healthcare || ["clinic", "doctors", "dentist"].includes(t.amenity)));
    return t.indoor === "room" || t["addr:floor"] || suite ? null : 0;
  }
  let level = null;
  for (const value of tokens(t.level)) {
    if (["g", "ground", "ground_floor"].includes(value)) return 0;
    const match = /^(-?\d+(?:\.\d+)?)(?:-(-?\d+(?:\.\d+)?))?$/u.exec(value);
    if (!match) continue;
    const a = +match[1],
      b = +(match[2] ?? match[1]);
    if (Math.min(a, b) <= 0 && Math.max(a, b) >= 0) return 0;
    for (const n of [a, b]) if (Number.isFinite(n) && (level === null || Math.abs(n) < Math.abs(level))) level = n;
  }
  return level;
}

// Name cues refine broad tags only. A label never selects a brand, logo,
// colour, construction date or an asset specific to a business.
const retailHints = [
  [/(?<!\p{L})(?:pawn ?(?:shops?|brokers?)|casa de empeños)(?!\p{L})/u, "pawnbroker"],
  [
    /(?<!\p{L})(?:thrift (?:shop|store)|second[ -]?hand|charity shop|kringloopwinkel|segunda mano)(?!\p{L})|リサイクルショップ/u,
    "second_hand",
  ],
  [/(?<!\p{L})(?:furniture|meubel(?:s|zaak|winkel)?|muebles)(?!\p{L})|家具店/u, "furniture"],
  [/(?<!\p{L})(?:record (?:shop|store)|music (?:store|shop)|vinyl records)(?!\p{L})|レコード店/u, "records"],
  [/(?<!\p{L})(?:boekhandel|boekwinkel|librer[ií]a|livraria)(?!\p{L})|書店|书店|本屋/u, "books"],
  [/(?<!\p{L})(?:papeler[ií]a|papeterie|stationery)(?!\p{L})|文具店/u, "stationery"],
  [/(?<!\p{L})(?:bicycles?|bike shop|fietsenwinkel|bicicletas)(?!\p{L})|自転車店|自行車行/u, "bicycle"],
  [/(?<!\p{L})(?:cell ?phones?|mobile phones?|telefonie|celulares)(?!\p{L})|手機店|手机店/u, "mobile_phone"],
  [/(?<!\p{L})(?:computers?|computer repair|inform[aá]tica)(?!\p{L})/u, "computer"],
  [/(?<!\p{L})(?:ferreter[ií]a|hardware store|bouwmaterialen)(?!\p{L})|五金店/u, "hardware"],
  [
    /(?<!\p{L})(?:supermarket|supermercado|supermarkt|minimart|minimarkt|épicerie)(?!\p{L})|超市|スーパー(?:マーケット)?$/u,
    "supermarket",
  ],
  [/(?<!\p{L})(?:bakkerij|panader[ií]a|padaria|bäckerei)(?!\p{L})|パン屋|麵包店|面包店/u, "bakery"],
  [/(?<!\p{L})(?:bloemist|bloemenwinkel|florister[ií]a)(?!\p{L})|花店|花屋/u, "florist"],
  [/(?<!\p{L})(?:kleding|kledingwinkel|moda|roupas|tienda de ropa)(?!\p{L})|服装店|洋服店/u, "clothes"],
  [/(?<!\p{L})(?:zapat(?:os|er[ií]a)|schoenen|schoenenwinkel)(?!\p{L})|靴店|鞋店/u, "shoes"],
  [/(?<!\p{L})(?:joyer[ií]a|juwelier)(?!\p{L})|宝石店|珠寶店/u, "jewelry"],
  [/(?<!\p{L})(?:farmacia|apotheek|farmácia)(?!\p{L})|藥房|薬局/u, "pharmacy"],
  [/(?<!\p{L})(?:cadeauwinkel|regalos)(?!\p{L})|土産店/u, "gift"],
];
const hints = [
  [/\b(?:tattoo(?:s|ing)?|piercing)\b/u, "tattoo"],
  [/\b(?:guitars?|violins?|luthier)\b/u, "musical_instrument"],
  [/\b(?:wedding dresses|tailor(?:ing|s)?|alterations|bridal)\b/u, "tailor"],
  [/\b(?:sweets|candy|confectionery|chocolates?)\b/u, "confectionery"],
  [/\b(?:fabrics?|textiles?|upholstery)\b/u, "fabric"],
  [/\b(?:yarn|needlework)\b/u, "yarn"],
  [/\b(?:hair|beauty|salon) suppl(?:y|ies)\b/u, "beauty_supply"],
  [/\b(?:toys?|games?)\b/u, "toys"],
  [/\b(?:mattress(?:es)?|bedding)\b/u, "mattress"],
  [/\b(?:auto repair|auto body|tires?|tyres?|motorcycles?)\b/u, "car_repair"],
  [/\b(?:pilates|yoga)\b/u, "yoga"],
  [/\b(?:spa|massage)\b/u, "spa"],
  [/\b(?:seafood|oysters?|fish\s*(?:&|and)\s*chips)\b/u, "seafood_dining"],
  [/\b(?:brunch|pancakes?|breakfast|cr[eê]pe(?:s|ries?)?)\b/u, "brunch"],
  [/\b(?:espresso|coffee roasters?)\b/u, "coffee"],
  [/\b(?:kebabs?|shawarma|gyros)\b/u, "kebab"],
  [/\b(?:hot ?pot|shabu[ -]shabu)\b|火鍋|火锅/u, "hotpot"],
  [/\b(?:barbecue|bbq|smokehouse|steak\s*house)\b/u, "barbecue"],
  [/\b(?:rotisserie|fried chicken)\b/u, "rotisserie"],
  [/\b(?:tacos?|taquer[ií]a|burritos?)\b/u, "tacos"],
  [/\b(?:burgers?|hamburgers?)\b/u, "burger"],
  [/\b(?:sandwich(?:es)?|bagels?)\b/u, "sandwich"],
  [/\b(?:billiards?|snooker|pool hall)\b/u, "billiards"],
  [/\b(?:gelato|ice cream|sorbet)\b/u, "ice_cream"],
  [/\b(?:pasta|trattoria)\b/u, "pasta"],
  [/\b(?:art gallery|galerie)\b/u, "gallery"],
  [/\b(?:donuts?|doughnuts?|pastr(?:y|ies)|cakes?)\b/u, "donuts"],
  [/\b(?:ramen|pho|phở|noodles?|xiao mian|udon)\b|拉面|拉麵/u, "noodles"],
  [/\b(?:dim sum|dumplings?)\b|點心|餃子|饺子/u, "dim_sum"],
  [/\b(?:boba|bubble tea)\b|珍珠奶茶/u, "bubble_tea"],
  [/\b(?:smoothies?|juice bar|fresh juice)\b/u, "juice"],
  [/\b(?:pizzeria|pizza)\b/u, "pizza"],
  [/\bsushi\b|寿司|壽司/u, "sushi"],
  [/\b(?:bakery|boulangerie)\b/u, "bakery"],
  [/\b(?:flowers?|florist|floral)\b/u, "florist"],
  [/\b(?:jewell?e?ry|jewelers?|jade)\b/u, "jewelry"],
  [/\b(?:nail|nails|manicure)\b/u, "nails"],
  [/\b(?:hair|barber)\b/u, "hairdresser"],
  [/\b(?:books?|bookstore|librairie)\b/u, "books"],
  [/\b(?:herbs?|ginseng)\b/u, "herbalist"],
  [/\b(?:tea|thé)\b/u, "tea"],
  [/\b(?:grocery|groceries|produce|market)\b/u, "greengrocer"],
  [/\b(?:gifts?|souvenirs?)\b/u, "gift"],
  [/\b(?:fashion|clothing|apparel)\b/u, "clothes"],
];
// A tag can mean different things on a restaurant and a retailer.
// For instance cuisine=seafood does not make a shop a fishmonger.
const menu = new Set(
  [...recipes].filter(([, r]) => ["restaurant", "cafe", "bakery"].includes(r.family)).map(([k]) => k),
);
const specialties = new Set([
  "noodles",
  "noodle",
  "ramen",
  "pho",
  "dim_sum",
  "dumplings",
  "dumpling",
  "sushi",
  "pizza",
  "bubble_tea",
  "boba",
  "juice",
  "juice_bar",
  "fruit_juice",
  "smoothie",
  "smoothies",
  "donut",
  "donuts",
  "bakery",
  "tea",
  "tacos",
  "burger",
  "ice_cream",
  "pasta",
  "sandwich",
  "fish_and_chips",
  "seafood_dining",
  "oyster",
  "shellfish",
  "poke",
  "barbecue",
  "bbq",
  "rotisserie",
  "fried_chicken",
  "steakhouse",
  "hotpot",
  "hot_pot",
  "shabu-shabu",
  "shabu_shabu",
  ...breakfast,
  "shawarma",
  "gyros",
  "kebab",
  "doner",
  "salad",
  "salad_bar",
]);
function dining(t, hint) {
  const cuisines = tokens(t.cuisine);
  const listed = cuisines.find((c) => specialties.has(c));
  if (listed) return listed;
  if (specialties.has(hint)) return hint;
  // Keep the retail fish counter distinct from a seafood dining room.
  if (cuisines.includes("seafood")) return "seafood_dining";
  if (["bar", "pub"].includes(t.amenity) && hint === "billiards") return hint;
  if (["bar", "pub"].includes(t.amenity) && (t.microbrewery === "yes" || t.brewery === "yes")) return "brewpub";
  if (t.shop === "bakery") return "bakery";
  if (t.amenity === "cafe" && !cuisines.length && (hint === "coffee" || t.shop === "coffee")) return "coffee";
  if (t.amenity === "ice_cream") return t.amenity;
  return cuisines.find((c) => menu.has(c)) ?? t.amenity;
}

function studio(t) {
  if (t.amenity !== "studio") return;
  if (["photography", "photo"].includes(t.studio)) return "photographer";
  if (["music", "audio", "recording", "radio"].includes(t.studio)) return "recording_studio";
  if (["art", "painting"].includes(t.studio)) return "studio_art";
}

// Broad medical tags often accompany a more specific service. Keep this
// vocabulary separate from retail categories with similar names.
function practice(t) {
  if (!active(t.healthcare) && !["dentist", "doctors", "clinic", "veterinary", "hospital"].includes(t.amenity)) return;
  const specific = (v) =>
    tokens(v).find((k) => ["waiting", "vet", "clinic", "rehab", "consult"].includes(recipes.get(k)?.stock[0]));
  if (["veterinary", "dentist"].includes(t.amenity)) return t.amenity;
  const role = specific(t.healthcare);
  if (role && !["doctor", "doctors", "alternative", "clinic", "hospital"].includes(role)) return role;
  return specific(t["healthcare:speciality"]) ?? role ?? specific(t.amenity) ?? "clinic";
}

// A cuisine describes what is served. Service tags describe how the room
// works. Keep the cuisine fitting so the player can choose equipment,
// then add the fixtures that distinguish seating from collection.
function diningRoom(t, family, stock) {
  const noSeats = t.takeaway === "only" || t.indoor_seating === "no";
  const table =
    ["table", "table_service"].includes(t.service) ||
    t["service:table"] === "yes" ||
    (t.amenity === "restaurant" && t.self_service === "no");
  const counter =
    ["fast_food", "food_court"].includes(t.amenity) ||
    ["yes", "only"].includes(t.self_service) ||
    ["counter", "counter_service"].includes(t.service) ||
    t["service:counter"] === "yes" ||
    stock.includes("pickup") ||
    stock.includes("orders");
  if (family !== "restaurant") {
    // Prepared drinks and frozen desserts need a work counter. A bakery
    // with café service keeps the display case. An ordinary retail bakery
    // still sells from racks. Only explicit evidence removes the seats.
    const specialty = ["scoops", "pastries", "juice", "bubble_tea"].includes(stock[0]);
    const serves = specialty || (family === "bakery" && t.amenity === "cafe");
    if (noSeats || serves || (counter && !table)) {
      return noSeats ? [stock[0], "orders", "pickup"] : [stock[0], "orders"];
    }
    return stock;
  }
  // Use water and everyday tableware in place of stemware when the
  // mapped menu suggests it. Offering takeaway does not rule out seating.
  const everyday =
    stock[0] === "brunch" || t["diet:halal"] === "yes" || t.alcohol === "no" || t["drink:alcohol"] === "no";
  const quick = !table && counter;
  if (noSeats || quick || everyday) {
    const main = stock[0];
    const items = ["orders"];
    if (!["orders", "restaurant0", "restaurant1"].includes(main)) items.unshift(main);
    // The same till doubles as a payment station for table service.
    if (noSeats) items.push("pickup");
    else if (!quick) items.push("restaurant0");
    return items;
  }
  if (table && counter) {
    const dishes = stock.filter((s) => s !== "pickup" && s !== "orders");
    // A burger or sandwich case in the first slot would request
    // merchandise racks. Keep it as a supporting ingredient instead.
    if (!dishes.length) return recipes.get("restaurant").stock;
    if (["burgers", "sandwich"].includes(dishes[0])) dishes.reverse();
    return dishes;
  }
  return stock;
}

// A tag can describe either a sales channel or the goods in the
// window. A rental shop with bikes or a charity bookshop can show
// the merchandise. Use product clues only for retail families.
function retail(t) {
  const shop = tokens(t.shop).filter(active);
  if (!shop.length) return;
  const resale = (key) => ["second_hand", "charity", "thrift", "thrift_store"].includes(key);
  const goods = (key) =>
    key !== "retail" && ["shop", "clothing", "grocery", "pharmacy", "bakery"].includes(recipes.get(key)?.family);
  const trade = shop.find((key) => recipes.has(key) && !resale(key) && key !== "retail");
  if (trade === "rental") {
    const hire = tokens(t.amenity).find((key) => key.endsWith("_rental") && goods(key));
    return tokens(t.rental).find(goods) ?? hire ?? trade;
  }
  if (trade) return trade;
  const product = tokens(t.product).find(goods);
  if (product) return product;
  if (shop.some(resale) || t.second_hand === "only") return "second_hand";
}

// An office describes the public entrance, even for a builder. Don't
// turn a newspaper office into a newsstand or a charity into a thrift shop.
function workplace(t) {
  const offices = tokens(t.office).filter(active);
  if (!offices.length) return;
  for (const key of offices) {
    if (["religion", "charity"].includes(key)) return "association";
    if (["telecommunication", "newspaper", "bank", "credit_union"].includes(key)) return "company";
    if (recipes.get(key)?.family === "office") return key;
  }
  return "office";
}

function fittings(t, seed) {
  const name = signNames(t).name.normalize("NFC").toLowerCase();
  const hint = hints.find(([re]) => re.test(name))?.[1];
  let type;
  if (food.has(t.amenity)) {
    type = dining(t, hint);
  } else if (t.shop === "laundry") {
    // A staffed cleaner has a rail of finished orders. In a laundromat
    // the public uses the machines. Prefer mapped service to a name hint.
    const machines = t.self_service === "yes" || t.dry_cleaning === "no";
    const staffed =
      t.dry_cleaning === "yes" ||
      (!/\b(?:coin[ -]?(?:op|laundry)|laundromat|self[ -]?service)\b/u.test(name) &&
        /\b(?:dry[ -]?clean(?:ing|ers?)?|cleaners|alterations)\b/u.test(name));
    type = !machines && staffed ? "dry_cleaning" : "laundry";
  } else if (t.shop === "clothes") {
    const subtype = choose(t.clothes);
    type = subtype && recipes.get(subtype).family === "clothing" ? subtype : "clothes";
  } else if (t.shop === "beauty") {
    const sub = choose(t.beauty);
    type =
      sub && recipes.get(sub).family === "hairdresser"
        ? sub
        : hint && recipes.get(hint).family === "hairdresser"
          ? hint
          : "beauty";
  } else if (["fitness_centre", "sports_centre"].includes(t.leisure)) {
    const sub = choose(t.sport);
    type = sub && recipes.get(sub).family === "gym" ? sub : hint === "yoga" ? hint : t.leisure;
  } else {
    type =
      retail(t) ??
      studio(t) ??
      practice(t) ??
      choose(t.amenity) ??
      choose(t.leisure) ??
      choose(t.tourism) ??
      workplace(t) ??
      choose(t.craft) ??
      (active(t.healthcare) || listed.has(t.amenity) ? "office" : undefined) ??
      retailHints.find(([re]) => re.test(name))?.[1] ??
      hint ??
      "retail";
  }
  const recipe = recipes.get(type);
  const { family } = recipe;
  let { stock } = recipe;
  // The branch is staffed. A cash machine is a secondary fixture,
  // only where mapped and where the player can fit its walk-up space.
  if (family === "bank" && stock.includes("bank0") && t.atm !== "yes") stock = ["bank1", "reception"];
  // Vary the dining room independently of frontage width and neighbors.
  // Cuisine alone is no evidence that customers see into the kitchen.
  if (["chinese", "cantonese", "sichuan", "szechuan"].includes(type)) {
    const main = name ? seedOf("display/" + seed) % 3 : 0;
    stock = [stock[main], ...stock.filter((_, i) => i !== main)];
  }
  if (family === "cafe" || (["restaurant", "bakery"].includes(family) && food.has(t.amenity))) {
    stock = diningRoom(t, family, stock);
  } else if (t.takeaway === "only" && food.has(t.amenity)) {
    stock = [...new Set([stock[0], "pickup"])];
  }
  return { family, stock };
}
export function validFittings(t) {
  return (
    families.has(t.family) &&
    Array.isArray(t.stock) &&
    t.stock.length >= 1 &&
    t.stock.length <= 4 &&
    t.stock.every((key) => fixtures.has(key))
  );
}

// Retain spellings exactly. Only use additional mapped labels in
// a different script, and skip a script already in the main line.
const scripts = [
  /\p{Script=Latin}/u,
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  /\p{Script=Hangul}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Greek}/u,
  /\p{Script=Bengali}/u,
];
export function signNames(tags) {
  const languages = Object.keys(tags)
    .filter((k) => /^name:[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/u.test(k))
    .sort()
    .map((k) => tags[k])
    .filter((s) => s.trim().length);
  const name = [tags.name, tags.official_name, tags.short_name, ...languages].find((s) => s?.trim()) ?? "";
  const seen = scripts.filter((re) => re.test(name));
  if (seen.length === 1) {
    const others = languages.filter((s) => !seen[0].test(s) && scripts.some((re) => re.test(s)));
    // Several translations are weak evidence for which one is displayed.
    if (others.length && others.every((s) => sameName(s, others[0]))) return { name, secondary: others[0] };
  }
  return { name };
}

const identity = (f) => f.source_key ?? JSON.stringify([f.point, f.tags.name, f.tags.shop, f.tags.amenity]);
const byKey = (a, b) => (identity(a) < identity(b) ? -1 : identity(a) > identity(b) ? 1 : 0);
const sameName = (a, b) => !!a && !!b && a.normalize().trim().toLowerCase() === b.normalize().trim().toLowerCase();

// A fully enclosed mapped unit may disappear when the massing merges
// overlapping outlines. Follow only explicit part relationships and
// complete containment. A clipped neighbour with a wall of its own stays.
function parentBuildings({ partsNotDrawn, overlaps }) {
  const parent = new Map();
  for (const [id, { host }] of partsNotDrawn ?? []) parent.set(id, host);
  const inside = (overlaps?.clips ?? []).filter(
    (c) => c.area_m2 === c.small_m2 && overlaps.left.get(c.small)?.pieces === 0,
  );
  for (const { small, large } of inside.sort((a, b) => a.large_m2 - b.large_m2 || a.large.localeCompare(b.large))) {
    if (!parent.has(small)) parent.set(small, large);
  }
  for (const [k, to] of parent) {
    let host = to;
    const seen = new Set([k]);
    while (parent.has(host)) {
      if (seen.has(host)) throw Error(k + ": circular building containment");
      seen.add(host);
      host = parent.get(host);
    }
    parent.set(k, host);
  }
  return parent;
}

const addressKeys = ["addr:street", "addr:housenumber"];
function addressField(k, query, mapped) {
  if (sameName(query[k], mapped[k])) return true;
  // A row of shops often has a single multi-address building outline.
  // Compare whole tokens. Ranges and ambiguous unit lists are not numbers.
  return (
    k === "addr:housenumber" &&
    !!query[k]?.trim() &&
    (mapped[k]?.split(";").some((v) => sameName(query[k], v)) ?? false)
  );
}

function addressMatch(buildings, roads, point, tags, node) {
  const full = addressKeys.every((k) => tags[k]?.trim());
  // Only a named indoor business can benefit from sub-metre tolerance
  // at a wall. Street equipment and outdoor facilities can be that close.
  const nearWall =
    node &&
    tags.name?.trim() &&
    (active(tags.shop) ||
      active(tags.office) ||
      active(tags.craft) ||
      active(tags.healthcare) ||
      food.has(tags.amenity) ||
      [
        "pharmacy",
        "bank",
        "theatre",
        "cinema",
        "clinic",
        "dentist",
        "doctors",
        "veterinary",
        "language_school",
        "prep_school",
        "childcare",
        "studio",
        "dojo",
      ].includes(tags.amenity) ||
      ["fitness_centre", "escape_game", "amusement_arcade", "bowling_alley"].includes(tags.leisure) ||
      tags.tourism === "gallery") &&
    tags.indoor !== "no" &&
    tags.location !== "outdoor" &&
    tags.outdoor !== "yes";
  if (!full && !nearWall) return null;
  const limit = full ? 12 : 1.4;
  const box = grow([...point, ...point], limit);
  const addressed = [],
    close = [];
  for (const b of buildings.near(box)) {
    const exact = full && addressKeys.every((k) => addressField(k, tags, b.tags));
    if (!exact && !nearWall) continue;
    if (b.area.some(([, ...courts]) => courts.some((r) => pointInRing(point, r)))) return null;
    let distance = Infinity,
      nearest;
    for (const [ring] of b.area)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          end = ring[(i + 1) % ring.length],
          { d, t } = nearestOn(point, a, end);
        if (d < distance) {
          distance = d;
          nearest = lerp(a, end, t);
        }
      }
    if (exact && distance <= limit) addressed.push({ b, nearest });
    if (nearWall && distance <= 1.4) close.push({ b, nearest, distance });
  }
  if (addressed.length > 1) return null;
  if (!addressed.length) {
    // Keep an exclusion zone beyond the snap distance, even where the
    // competing wall carries a different address or belongs to a garage.
    if (close.length !== 1 || close[0].distance > 0.6) return null;
    const other = close[0].b.tags;
    if (
      ["roof", "shed", "garage", "garages", "carport", "greenhouse"].includes(other.building) ||
      addressKeys.some((k) => tags[k]?.trim() && other[k]?.trim() && !addressField(k, tags, other))
    )
      return null;
  }
  const { b, nearest } = addressed[0] ?? close[0];
  const path = [point, nearest],
    corridor = boxOf(path);
  if (roads.near(corridor).some((line) => lineCrossings(path, line).length)) return null;
  if (
    buildings
      .near(corridor)
      .some((other) => other !== b && other.area.some(([r]) => lineCrossings(path, [...r, r[0]]).length))
  )
    return null;
  return b;
}

// Assign a point once, even on a shared wall. Use original map polygons
// (including their holes), never the rounded edges of the rendered model.
export function tenantsIn(features, layers = {}) {
  const buildings = new BoxIndex(),
    roads = new BoxIndex(),
    points = new BoxIndex(),
    byBuilding = new Map();
  const parent = parentBuildings(layers);
  for (const f of features) {
    if (f.area && f.tags.building && f.tags.building !== "no") buildings.add(boxOf(f.area.flat(2)), f);
    if (
      f.line &&
      f.tags.highway &&
      (!f.tags.bridge || f.tags.bridge === "no") &&
      (!f.tags.tunnel || f.tags.tunnel === "no")
    )
      roads.add(boxOf(f.line), f.line);
  }
  for (const f of features) {
    const host = parent.get(f.source_key);
    if ((!host && f.tags.building && f.tags.building !== "no") || !business(f.tags)) continue;
    const point = f.point ?? (f.area && centroid(f.area));
    if (!point) continue;
    const box = [...point, ...point];
    const hosts = buildings.near(box).filter((b) => pointInMultiPolygon(point, b.area));
    const record = { ...f, point };
    // An address match, then the smallest enclosing footprint, then map id.
    const rank = (b) => addressKeys.filter((k) => addressField(k, f.tags, b.tags)).length;
    hosts.sort((a, b) => rank(b) - rank(a) || area(a.area) - area(b.area) || byKey(a, b));
    const matched = host ?? (hosts[0] ?? addressMatch(buildings, roads, point, f.tags, !!f.point))?.source_key;
    if (!matched) {
      points.add(box, record);
      continue;
    }
    const key = parent.get(matched) ?? matched;
    if (!byBuilding.has(key)) byBuilding.set(key, []);
    byBuilding.get(key).push(record);
  }
  return (ring, key, tags, courts = []) => {
    if (parent.has(key)) return [];
    const records = [
      ...(byBuilding.get(key) ?? []),
      ...points
        .near(boxOf(ring))
        .filter((f) => pointInRing(f.point, ring) && !courts.some((hole) => pointInRing(f.point, hole))),
    ].map((f) => ({ ...f }));
    // An area and a named point inside it commonly describe one business.
    // Merge evidence in map-id order and prefer the point's own tags.
    // Do not collapse branches mapped on separate floors.
    const sameBusiness = (a, b) =>
      sameName(a.name, b.name) && (!a.level || !b.level || accessLevel(a) === accessLevel(b));
    records.sort(byKey);
    const stores = records.filter((f) => !f.area);
    for (const area of records.filter((f) => f.area)) {
      const point = stores.find(
        (p) => !p.area && sameBusiness(p.tags, area.tags) && pointInMultiPolygon(p.point, area.area),
      );
      if (point) point.tags = { ...area.tags, ...point.tags };
      else stores.push(area);
    }
    if (business(tags)) {
      const point = stores.find((p) => sameBusiness(p.tags, tags));
      if (point) point.tags = { ...tags, ...point.tags };
      else if (tags.name || !stores.length) stores.push({ source_key: key, tags });
    }
    // A point inside a shop may sit nearer its back alley. Only a
    // single establishment can safely borrow the building's street.
    const street = tags["addr:street"]?.trim();
    const single = stores.length === 1 && street && !street.includes(";");
    return stores.sort(byKey).map((f) => {
      const names = signNames(f.tags);
      const seed = seedOf(JSON.stringify([identity(f), names.name]));
      const number = "addr:housenumber";
      const agrees = !f.tags[number] || !tags[number] || addressField(number, f.tags, tags);
      return {
        point: f.point,
        street: f.tags["addr:street"]?.trim() || (single && agrees ? street : undefined),
        level: accessLevel(f.tags),
        ground: !!(f.tags.level || f.tags["addr:floor"]) && accessLevel(f.tags) === 0,
        tenant: { ...names, ...fittings(f.tags, seed), seed },
      };
    });
  };
}
