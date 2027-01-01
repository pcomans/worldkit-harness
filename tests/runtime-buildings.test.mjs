import assert from "node:assert/strict";
import test from "node:test";
import { describedFinish, facadeFor as plan, tenantsIn, checkFacade } from "../pipeline/lib/runtime-buildings.mjs";

const facadeFor = (m, faces, tags, pick, ...args) =>
  plan(
    m,
    [{ outline: m.outline, courtyards: m.courtyards, faces, bottom: -0.25, top: m.height.m }],
    tags,
    pick(m.outline, m.map_id, tags, m.courtyards),
    ...args,
  );
const lot = {
  outline: [
    [0, 0],
    [9, 0],
    [9, 12],
    [0, 12],
  ],
  map_id: "w33",
  levels: 3,
  height: { m: 10 },
  base: { elevation_m: 2 },
  courtyards: [],
};
const faces = ["street", "party", "back", "party"].map((kind) => ({ kind, party: [] }));
const tenant = {
  source_key: "n1",
  point: [3, 2],
  tags: { amenity: "restaurant", cuisine: "thai", name: "Sample & Co." },
};
const fit = (tags, points = [tenant], m = lot, edges = faces) => facadeFor(m, edges, tags, tenantsIn(points), () => 0);

const store = (id, x, y, tags) => ({ source_key: "n" + id, point: [x, y], tags });
const tenants = (o) =>
  o.facade.volumes[0].fronts.flatMap((street) => street.shops.map(({ tenant, end }) => ({ ...tenant, end })));
const structure = ({ volumes, ...building }) => ({
  ...building,
  volumes: volumes.map(({ fronts, ...shell }) => ({
    ...shell,
    fronts: fronts.map(({ shops, suites, display, ...edge }) => edge),
  })),
});

test("architecture and local grade are independent of the tenant list", () => {
  const a = fit({ "building:architecture": "victorian" });
  assert.equal(a.facade.style, "victorian");
  const [shop] = tenants(a);
  assert.deepEqual([shop.name, shop.stock[0]], ["Sample & Co.", "thai"]);
  assert.deepEqual(a.position, [4.5, 2, 0]);
  assert.equal(a.heading, 0);
  assert.deepEqual(a.facade.volumes[0].outline, [
    [-4.5, 0],
    [4.5, 0],
    [4.5, 12],
    [-4.5, 12],
  ]);
  const retail = fit({ "building:architecture": "victorian" }, [store(4, 5, 3, { shop: "clothes" })]);
  assert.deepEqual(structure(a.facade), structure(retail.facade));
  assert.deepEqual(tenants(fit({ building: "apartments" }, [])), []);
  assert.deepEqual(tenants(fit({ "building:architecture": "modern" })), [shop]);
  assert.deepEqual(fit({ "building:architecture": "victorian" }), a);
  for (const bad of [
    { cuteness: 1.5 },
    { name: "old" },
    { volumes: [] },
    ...[{ roof: [0, 1, 99] }, { outline: [] }, { fronts: [] }].map((v) => ({
      volumes: [{ ...a.facade.volumes[0], ...v }],
    })),
  ])
    assert.throws(() => checkFacade({ ...a.facade, ...bad }), /facade/);
});

test("tenants follow the oriented street in stable order, with a door and a window apiece", () => {
  const book = store(2, 8, 5, { shop: "books", name: "Pages" });
  const bakery = store(3, 4.2, 3, { shop: "bakery", name: "Crumb (East)" });
  const a = fit({}, [book, bakery, tenant]);
  assert.deepEqual(fit({}, [tenant, book, bakery]), a);
  assert.deepEqual(
    tenants(a).map((t) => t.name),
    ["Sample & Co.", "Crumb (East)", "Pages"],
  );
  assert.deepEqual(
    tenants(a).map((t) => t.end),
    [3, 6, 9],
  );
  assert.equal(new Set(tenants(a).map((t) => t.seed)).size, 3);
  assert.equal(tenants(fit({}, [book]))[0].seed, tenants(a)[2].seed);
  const bad = structuredClone(a.facade);
  bad.volumes[0].fronts[0].shops[0].end = 0;
  assert.throws(() => checkFacade(bad), /facade/);
  const extra = structuredClone(a.facade);
  extra.volumes[0].fronts[0].shops[1].tenant.logo = "any";
  assert.throws(() => checkFacade(extra), /facade/);
});

test("grade along each street, corner tenant assignment and a real jog all survive", () => {
  const m = {
    ...lot,
    outline: [
      [0, 0],
      [9, 0],
      [9, 12],
      [4, 12],
      [4, 9],
      [0, 9],
    ],
  };
  const side = store(2, 8.7, 7, { shop: "florist", name: "Petals" });
  const o = facadeFor(
    m,
    [faces[0], faces[0], ...faces.slice(1), faces[1]],
    {},
    tenantsIn([tenant, side]),
    (x, y) => x / 8 + y / 10,
  );
  assert.equal(o.facade.volumes[0].outline.length, 6);
  assert.equal(o.facade.volumes[0].roof.length, 12);
  const fronts = o.facade.volumes[0].fronts;
  assert.deepEqual(
    fronts.map((f) => f.shops[0].tenant.name),
    ["Petals", "Sample & Co."],
  );
  assert.equal(fronts[0].edge, 0);
  assert.equal(fronts[0].grade.at(-1), 2.325);
  assert.ok(fronts[1].end < 9 && fronts[0].start > 0);
  assert.equal(o.heading, 49152);
  assert.deepEqual(o.position, [9, 2, -6]);
});

test("only street walls can have displays and redundant party corners disappear", () => {
  const split = fit(
    {},
    [tenant],
    {
      ...lot,
      outline: [
        [0, 0],
        [9, 0],
        [9, 7],
        [9, 12],
        [0, 12],
      ],
    },
    [...faces.slice(0, 2), ...faces.slice(1)],
  );
  assert.equal(split.facade.volumes[0].outline.length, 4);
  assert.equal(
    fit(
      {},
      [tenant],
      lot,
      faces.map((f) => ({ ...f, kind: "party" })),
    ),
    null,
  );
  assert.equal(fit({}, [store(8, 13, 2, { shop: "books" })]), null);
  assert.equal(fit({}, [tenant], lot, [{ ...faces[0], party: [{ from: 0, to: 9 }] }, ...faces.slice(1)]), null);
});

test("mapped names survive verbatim, never borrowed from brand or silently truncated", () => {
  const label = "小店 · Cafè & Co.’s " + "Bookshop ".repeat(5);
  assert.equal(tenants(fit({ shop: "gift", name: label }, []))[0].name, label);
  assert.equal(tenants(fit({ amenity: "fast_food", brand: "Brand" }, []))[0].name, "");
  const upstairs = fit({ amenity: "cafe", name: "A", level: "1" }, []);
  assert.deepEqual(tenants(upstairs), []);
  assert.equal(upstairs.facade.volumes[0].fronts[0].suites[0].tenant.name, "A");
  const a = fit({ amenity: "cafe", name: "A" }, [
    store(2, 2, 1, { shop: "clothes", level: "1" }),
    store(3, 4, 1, { shop: "vacant" }),
    store(4, 5, 1, { shop: "no" }),
    store(5, 6, 1, { shop: "clothes", level: "0;1", name: "B" }),
  ]);
  assert.deepEqual(
    tenants(a)
      .map((t) => t.name)
      .sort(),
    ["A", "B"],
  );
  assert.deepEqual(tenants(fit(tenant.tags)), tenants(fit({})));
});

test("a mapped business area belongs to its building, a shared boundary node to only one", () => {
  const building = (id, x) => ({
    source_key: id,
    tags: { building: "yes" },
    area: [[lot.outline.map(([u, v]) => [u + x, v])]],
  });
  const side = { ...lot, map_id: "w34", outline: building("w34", 9).area[0][0] };
  const area = {
    source_key: "w9",
    area: [
      [
        [
          [1, 1],
          [4, 1],
          [4, 4],
          [1, 4],
          [1, 1],
        ],
      ],
    ],
    tags: { shop: "tea", name: "Teapot" },
  };
  const point = store(8, 9, 1, { shop: "toys", name: "Kites" });
  const data = [building("w34", 9), point, area, building("w33", 0)];
  const entries = [fit({}, data), fit({}, data, side)].filter(Boolean).flatMap(tenants);
  assert.deepEqual(entries.map((t) => t.name).sort(), ["Kites", "Teapot"]);
});

test("building dates select architecture independently of business opening dates", () => {
  assert.equal(fit({ start_date: "1895" }).facade.style, "victorian");
  assert.equal(fit({ start_date: "1908" }).facade.style, "edwardian");
  assert.equal(fit({ start_date: "2013" }).facade.style, "modern");
  assert.equal(fit({ "building:architecture": "edwardian", start_date: "1895" }).facade.style, "edwardian");
  assert.equal(fit({ shop: "books", start_date: "1895" }, []).facade.style, fit({ shop: "books" }, []).facade.style);
});

test("business tags compose furnishings, cuisine and merchandise, with a general retail recipe", () => {
  const choose = (tags) => tenants(fit(tags, []))[0].stock;
  for (const [tags, asset] of [
    [{ shop: "bubble_tea" }, "bubble_tea"],
    [{ amenity: "restaurant", cuisine: "regional;chinese" }, "dim_sum"],
    [{ amenity: "restaurant", cuisine: "noodle" }, "noodles"],
    [{ amenity: "cafe", name: "West Donuts" }, "pastries"],
    [{ shop: "beauty", beauty: "nails" }, "nails"],
    [{ shop: "books" }, "books"],
    [{ shop: "unlisted" }, "shop0"],
    [{ shop: "yes", name: "East Flower Market" }, "flowers"],
  ])
    assert.equal(choose(tags)[0], asset);
  assert.notDeepEqual(choose({ shop: "shoes" }), choose({ shop: "clothes" }));
  assert.notDeepEqual(choose({ shop: "alcohol" }), choose({ shop: "greengrocer" }));
  assert.notDeepEqual(choose({ amenity: "cafe", takeaway: "only" }), choose({ amenity: "cafe" }));
});

test("a trade office and a retail outlet with a similar tag have different public rooms", () => {
  const first = (tags) => tenants(fit(tags, []))[0].stock[0];
  for (const tags of [
    { office: "religion" },
    { office: "charity" },
    { office: "collectables" },
    { office: "company", craft: "builder" },
    { office: "telecommunication" },
    { office: "newspaper" },
  ]) {
    assert.ok(["desks", "reception"].includes(first(tags)), JSON.stringify(tags));
  }
  assert.equal(first({ office: "company", shop: "religion" }), "books");
  assert.equal(first({ office: "company", shop: "newspaper" }), "paper");
  assert.equal(first({ shop: "rental", amenity: "bicycle_rental" }), "bicycle");
  assert.equal(first({ shop: "rental", amenity: "car_rental" }), "motors");
  assert.equal(first({ shop: "retail", name: "Épicerie du Quartier" }), "checkout");
  assert.equal(first({ shop: "yes", name: "Oficina de Informática" }), "computers");
  assert.equal(first({ shop: "yes", name: "Amóda" }), "shop0");
  assert.equal(first({ shop: "yes", office: "no", name: "A Thrift Store" }), "clothing1");
});

test("resale stock follows the goods before the business model", () => {
  const pick = (tags) => tenants(fit(tags, []))[0].stock;
  assert.deepEqual(pick({ shop: "second_hand" }), ["clothing1", "books", "lamps", "sofa"]);
  assert.deepEqual(pick({ shop: "charity" }), pick({ shop: "second_hand" }));
  assert.deepEqual(pick({ shop: "second_hand;books" }), pick({ shop: "books" }));
  assert.deepEqual(pick({ shop: "books;second_hand" }), pick({ shop: "books" }));
  assert.deepEqual(pick({ shop: "charity", product: "furniture" }), pick({ shop: "furniture" }));
  assert.deepEqual(pick({ shop: "yes", second_hand: "only" }), pick({ shop: "second_hand" }));
  assert.deepEqual(pick({ shop: "clothes", second_hand: "only", name: "Thrift Books" }), pick({ shop: "clothes" }));
  assert.deepEqual(pick({ shop: "collector" }), ["editions", "books", "records"]);
  assert.deepEqual(pick({ shop: "pawnbroker" }), ["jewels", "guitar", "camera", "phones"]);
  assert.deepEqual(pick({ office: "charity" }), pick({ office: "association" }));
});

test("a financial office has desks and only an explicit bank machine merits floor space", () => {
  const pick = (tags) => tenants(fit(tags, []))[0];
  for (const tags of [{ office: "bank" }, { office: "financial" }, { office: "financial_advisor" }]) {
    const tenant = pick(tags);
    assert.equal(tenant.family, "office");
    assert.equal(tenant.stock[0], "desks");
  }
  for (const tags of [
    { amenity: "bank" },
    { amenity: "bank", atm: "no" },
    { amenity: "bureau_de_change" },
    { amenity: "money_transfer" },
    { shop: "money_lender" },
  ]) {
    const tenant = pick(tags);
    assert.equal(tenant.family, "bank");
    assert.equal(tenant.stock[0], "bank1");
    assert.ok(!tenant.stock.includes("bank0"));
  }
  const branch = pick({ amenity: "bank", atm: "yes", office: "bank" });
  assert.deepEqual(branch.stock, ["bank1", "bank0"]);
});

test("a mapped subtype or trade takes priority over a retail name cue", () => {
  const pick = (tags) => tenants(fit(tags, []))[0].stock;
  for (const [tags, first] of [
    [{ shop: "yes", product: "building_materials" }, "workbench"],
    [{ shop: "rental", rental: "bicycle" }, "bicycle"],
    [{ shop: "rental", rental: "car" }, "motors"],
    [{ shop: "rental", rental: "tools" }, "workbench"],
    [{ shop: "rental", rental: "yes" }, "reception"],
    [{ shop: "yes", name: "Lantern Pawn Shop" }, "jewels"],
    [{ shop: "yes", name: "Orchard Thrift Store" }, "clothing1"],
    [{ shop: "yes", name: "Village Boekhandel" }, "books"],
    [{ shop: "yes", name: "Papelería del Alba" }, "paper"],
    [{ shop: "yes", name: "東口自転車店" }, "bicycle"],
    [{ shop: "yes", name: "Old Clock", craft: "watchmaker" }, "jewels"],
    [{ shop: "yes", product: "books", name: "Green Florist" }, "books"],
    [{ shop: "yes", product: "sandwich", name: "Plain Trading" }, "shop0"],
    [{ shop: "yes", product: "unknown", name: "Corner Music Store" }, "records"],
    [{ shop: "yes", name: "The Pawn Moves" }, "shop0"],
    [{ shop: "lighting" }, "lamps"],
    [{ shop: "art_supplies" }, "paint"],
    [{ shop: "nutrition_supplements" }, "pharmacy0"],
    [{ shop: "window_blind" }, "rolls"],
    [{ craft: "caterer" }, "pickup"],
    [{ craft: "signmaker" }, "press"],
    [{ craft: "cleaning" }, "reception"],
    [{ craft: "handicraft" }, "pottery"],
    [{ craft: "distillery" }, "bottles"],
    [{ shop: "phone" }, "phones"],
    [{ shop: "yes", name: "The Home Furniture Shop" }, "sofa"],
    [{ shop: "household", name: "The Home Furniture Shop" }, "pottery"],
  ]) {
    assert.equal(pick(tags)[0], first, JSON.stringify(tags));
  }
  assert.equal(pick({ shop: "unlisted" })[0], "shop0");
  assert.equal(fit({ shop: "disused:cosmetics" }, []), null);
});

test("drink preparation, seating and pickup are separate properties of a café", () => {
  const stock = (tags) => tenants(fit({ amenity: "cafe", ...tags }, []))[0].stock;
  assert.deepEqual(stock({ cuisine: "bubble_tea" }), ["bubble_tea", "orders"]);
  assert.deepEqual(stock({ name: "Tall Glass Smoothies" }), ["juice", "orders"]);
  assert.deepEqual(stock({ cuisine: "juice_bar", indoor_seating: "no" }), ["juice", "orders", "pickup"]);
  assert.deepEqual(stock({ amenity: "ice_cream", takeaway: "yes" }), ["scoops", "orders"]);
  assert.deepEqual(stock({ cuisine: "coffee_shop", takeaway: "only" }), ["espresso", "orders", "pickup"]);
  assert.deepEqual(stock({ cuisine: "tea", self_service: "yes" }), ["tea", "orders"]);
  assert.deepEqual(stock({ cuisine: "donut" }), ["pastries", "orders"]);
  assert.deepEqual(stock({ shop: "bakery" }), ["bakery0", "orders"]);
  assert.deepEqual(stock({ cuisine: "coffee", service: "table" }), ["espresso", "cafe1", "pastries"]);
  assert.deepEqual(stock({ amenity: undefined, shop: "bakery" }), ["bakery0", "pastries", "bakery1"]);
  assert.deepEqual(stock({ amenity: undefined, shop: "bubble_tea" }), ["bubble_tea", "orders"]);
  assert.equal(tenants(fit({ shop: "beverages", name: "Fresh Juice" }, []))[0].family, "bar");
});

test("a crêperie serves breakfast even when coffee is also mapped", () => {
  const stock = (tags) => tenants(fit({ amenity: "restaurant", ...tags }, []))[0].stock;
  for (const cuisine of ["crepe;coffee_shop", "coffee_shop;crêpes", "creperie", "crêperie", "crepes"]) {
    assert.deepEqual(stock({ cuisine, takeaway: "yes" }), ["brunch", "orders", "restaurant0"]);
  }
  assert.deepEqual(stock({ name: "Bright Crêpes", amenity: "cafe" }), ["brunch", "orders", "restaurant0"]);
  assert.deepEqual(stock({ cuisine: "crepe", takeaway: "only" }), ["brunch", "orders", "pickup"]);
  assert.deepEqual(stock({ cuisine: "crepe", service: "counter" }), ["brunch", "orders"]);
  assert.equal(stock({ name: "Crepe Paper", cuisine: "sushi" })[0], "sushi");
});

test("dining service is independent of cuisine, signage and the host building", () => {
  const choose = (tags) => tenants(fit({ amenity: "restaurant", ...tags }, []))[0].stock;
  assert.deepEqual(choose({ amenity: "fast_food" }), ["orders"]);
  assert.deepEqual(choose({ cuisine: "burger", "service:table": "yes" }), ["restaurant0", "burgers"]);
  assert.deepEqual(choose({ cuisine: "sandwich", self_service: "no" }), ["restaurant1", "sandwich"]);
  assert.deepEqual(choose({ amenity: "food_court", cuisine: "mexican" }), ["tacos", "orders"]);
  assert.deepEqual(choose({ amenity: "fast_food", cuisine: "chicken", indoor_seating: "no" }), [
    "rotisserie",
    "orders",
    "pickup",
  ]);
  assert.deepEqual(choose({ cuisine: "sushi", takeaway: "only" }), ["sushi", "orders", "pickup"]);
  assert.deepEqual(choose({ cuisine: "pizza", self_service: "yes" }), ["pizza", "orders"]);
  // The same everyday tableware can accompany waiter service.
  assert.deepEqual(choose({ cuisine: "bengali", "diet:halal": "yes" }), ["indian", "orders", "restaurant0"]);
  assert.deepEqual(choose({ cuisine: "pasta", alcohol: "no", service: "table" }), ["pasta", "orders", "restaurant0"]);
  assert.deepEqual(choose({ cuisine: "bangladeshi", service: "table" }), ["indian", "restaurant1", "restaurant0"]);
  assert.ok(!choose({ cuisine: "italian", takeaway: "yes" }).includes("orders"));
  assert.ok(!choose({ amenity: "pub", self_service: "yes" }).includes("orders"));
  const tags = { name: "Small Spoon", cuisine: "sandwich" };
  const a = fit({ ...tags, amenity: "fast_food" }, []);
  const b = fit({ ...tags, amenity: "restaurant", service: "table" }, []);
  assert.deepEqual(structure(a.facade), structure(b.facade));
  assert.equal(tenants(a)[0].name, tags.name);
  assert.equal(tenants(b)[0].name, tags.name);
  assert.ok(!tenants(b)[0].stock.some((key) => ["pickup", "orders"].includes(key)));
});

test("the kit never becomes a street prop and cannot be placed as a full GLB", async () => {
  const { validateVariant } = await import("../pipeline/lib/structure-models.mjs");
  const v = {
    name: "street-front",
    config: { family: "facade", layout: 8 },
    colliders: [],
    lods: [35, 95, 220, 2000].map((until_m, i) => ({
      file: "street-front-" + i + ".glb",
      sha256: "c".repeat(64),
      bytes: 256,
      triangles: 30 - i,
      until_m,
    })),
  };
  assert.doesNotThrow(() => validateVariant(v));
  for (const layout of [undefined, 1, 2, 3, 4, 5, 6, 7]) {
    assert.throws(() => validateVariant({ ...v, config: { ...v.config, layout } }), /facade layout/);
  }
  assert.throws(() => validateVariant({ ...v, colliders: [{}] }), /facade/);
  assert.throws(() => checkFacade({ ...fit({}).facade, logo: "any" }), /facade/);
});
test("the building identity survives placement and is not optional", () => {
  const { facade } = fit({});
  assert.equal(facade.key, lot.map_id);
  for (const key of [null, "", "shop", "n123", "w32/1"]) assert.throws(() => checkFacade({ ...facade, key }), /facade/);
  assert.doesNotThrow(() => checkFacade({ ...facade, key: "r32" }));
});

test("a roof anchor counts only ordinary structures in the library", async () => {
  const { resolveAsset } = await import("../pipeline/lib/landscape.mjs");
  const variants = [
    { name: "street-front", config: { family: "facade" } },
    { name: "hut", config: { family: "shelter" } },
  ];
  const anchor = { kind: "structure", variant: "hut", id: "roof", at: [0, 0], heading_deg: 0 };
  assert.equal(resolveAsset(anchor, variants).variant_index, 0);
  assert.throws(() => resolveAsset({ ...anchor, variant: "street-front" }, variants), /no structure/);
});

test("triangulate around a courtyard and keep its openings out of the street", () => {
  const court = [
    [2, 3],
    [7, 3],
    [7, 8],
    [2, 8],
  ];
  const m = { ...lot, courtyards: [court] };
  const f = fit({}, [tenant], m).facade;
  assert.deepEqual(f.volumes[0].holes, [4]);
  assert.equal(f.volumes[0].outline.length, 8);
  assert.equal(f.volumes[0].roof.length, 24);
  assert.throws(() => checkFacade({ ...f, volumes: [{ ...f.volumes[0], holes: [3] }] }), /facade/);
  assert.deepEqual(fit({}, [tenant], { ...m, courtyards: [[...court].reverse()] }).facade, f);
  assert.equal(fit({}, [store(3, 5, 6, { shop: "clothes" })], m), null);
});

test("narrow bays can share a short frontage without one tenant taking all the space", () => {
  const small = {
    ...lot,
    outline: [
      [0, 0],
      [4.95, 0],
      [4.95, 9],
      [0, 9],
    ],
  };
  const shops = tenants(fit({}, [tenant, store(2, 3.5, 4, { shop: "books" })], small));
  assert.equal(shops.length, 2);
  assert.ok(shops[0].end >= 2.4 && 4.95 - shops[0].end >= 2.4);
});

test("an address match on a corner beats a closer frontage", () => {
  const name = "Peak Walk";
  const edges = [{ ...faces[0], streets: ["w1"] }, { ...faces[0], streets: ["w2"] }, ...faces.slice(2)];
  const places = tenantsIn([store(4, 3, 0.5, { "addr:street": name, shop: "gift" })]);
  const obj = facadeFor(lot, edges, {}, places, () => 0, new Map([["w2", name]]));
  assert.equal(obj.facade.volumes[0].fronts[0].shops.length, 1);
  assert.equal(obj.facade.volumes[0].fronts[1].shops.length, 0);
});

test("a sole tenant can use a single street on its building while retaining its own address evidence", () => {
  const own = { "addr:street": "Hill Lane", "addr:housenumber": "21" };
  const client = { shop: "car_repair", name: "Wheel Works" };
  const one = (extra = {}, building = own) =>
    tenantsIn([store(1, 1, 2, { ...client, ...extra })])(lot.outline, lot.map_id, building)[0].street;
  assert.equal(one(), "Hill Lane");
  assert.equal(one({ "addr:housenumber": "35" }), undefined);
  assert.equal(one({ "addr:street": "Mill Road" }), "Mill Road");
  assert.equal(one({}, { ...own, "addr:street": "Hill Lane;Mill Road" }), undefined);
  const both = tenantsIn([store(1, 1, 2, client), store(2, 3, 1, { shop: "bakery" })])(lot.outline, lot.map_id, own);
  assert.ok(both.every((t) => !t.street));
});

test("nearly empty shop windows do not occur across a long frontage", () => {
  const a = tenants(fit({ shop: "shoes", name: "The Last" }, []))[0];
  assert.ok(a.stock.includes("accessories") && a.stock.includes("shoes"));
  const fashion = tenants(fit({ shop: "clothes", clothes: "shoes" }, []))[0];
  assert.deepEqual(fashion.stock, a.stock);
  assert.equal(tenants(fit({ shop: "clothes", clothes: "jewellery" }, []))[0].stock[0], "jewels");
});

test("a long prewar masonry frontage and a modern infill keep their architectural cues", () => {
  const m = {
    ...lot,
    outline: [
      [0, 0],
      [32, 0],
      [32, 12],
      [0, 12],
    ],
  };
  for (const shop of ["grocery", "books"]) {
    const { facade } = fit({ shop, "building:material": "brick", "building:year": "1926" }, [], m);
    assert.equal(facade.style, "commercial");
    assert.equal(facade.finish, "brick");
    assert.equal(fit({ shop, "building:material": "glass", "building:year": "2001" }, [], m).facade.style, "modern");
  }
});

test("a place can set cuteness independently of the mapped lot and every business decision", () => {
  const build = (n) => facadeFor(lot, faces, {}, tenantsIn([tenant]), () => 0, new Map(), n).facade;
  for (const n of [0, 0.25, 1]) {
    assert.equal(build(n).cuteness, n);
    assert.deepEqual(build(n), { ...build(undefined), cuteness: n });
  }
});

test("a textile shop cuts cloth and a supply shop sells products", () => {
  const pick = (tags) => tenants(fit(tags, []))[0].stock;
  for (const shop of ["fabric", "sewing", "haberdashery", "textiles"]) {
    assert.deepEqual(pick({ shop }), ["rolls", "bolts", "cutting"]);
  }
  assert.deepEqual(pick({ shop: "yes", name: "Woven Fabrics" }), ["rolls", "bolts", "cutting"]);
  assert.deepEqual(pick({ shop: "carpet" }), ["rolls"]);
  assert.deepEqual(pick({ shop: "beauty", name: "Corner Beauty Supply & Salon" }), ["beauty", "salon"]);
  assert.deepEqual(pick({ shop: "perfumery" }), ["beauty", "checkout"]);
  assert.equal(pick({ shop: "beauty", beauty: "nails", name: "Corner Beauty Supply" })[0], "nails");
  assert.equal(pick({ shop: "beauty", name: "The Beauty Spot" })[0], "salon");
});

test("a broad cuisine does not place an open kitchen in view", () => {
  for (const cuisine of ["chinese", "sichuan", "cantonese", "hotpot"]) {
    const { stock } = tenants(fit({ amenity: "restaurant", cuisine, name: "Sample Kitchen" }, []))[0];
    assert.ok(!stock.includes("wok"));
  }
});

test("a cleaning counter returns clothes while a self-service laundry offers machines", () => {
  const pick = (tags) => tenants(fit(tags, []))[0];
  for (const tags of [
    { shop: "dry_cleaning" },
    { shop: "laundry", dry_cleaning: "yes" },
    { shop: "laundry", name: "Pine Cleaners" },
    { shop: "laundry", name: "My dry-cleaning" },
    { shop: "laundry_service", name: "Laundry & Alterations" },
  ]) {
    const t = pick(tags);
    assert.equal(t.family, "laundry");
    assert.deepEqual(t.stock, ["clothing1", "checkout"]);
  }
  for (const tags of [
    { shop: "laundry", name: "Spin" },
    { shop: "laundry", dry_cleaning: "no", name: "Pine Cleaners" },
    { shop: "laundry", self_service: "yes", name: "Pine Cleaners" },
    { shop: "laundry", name: "Coin Laundry & Cleaners" },
  ]) {
    assert.deepEqual(pick(tags).stock, ["laundry0", "laundry1"]);
  }
  assert.equal(pick({ shop: "clothes", name: "Cleaners" }).family, "clothing");
});

test("a cuisine stays a food service, and subtypes and specialties beat the broad category", () => {
  const choose = (tags) => tenants(fit(tags, []))[0];
  const eat = (cuisine, name) => choose({ amenity: "restaurant", cuisine, name });
  assert.equal(eat("seafood", "Harbor").family, "restaurant");
  assert.equal(eat("japanese;sushi", "A").stock[0], "sushi");
  assert.equal(eat("asian", "Side Street Ramen").stock[0], "noodles");
  assert.equal(eat("chinese", "Happy Dumpling").stock[0], "dim_sum");
  assert.equal(eat("chinese", "First Xiao Mian").stock[0], "noodles");
  assert.equal(eat("mexican", "B").stock[0], "tacos");
  assert.equal(eat("italian", "C").stock[0], "pasta");
  assert.equal(eat("italian", "Test Pizzeria").stock[0], "pizza");
  assert.equal(eat("sandwich", "Corner").stock[0], "sandwich");
  assert.equal(eat("burger", "D").stock[0], "burgers");
  assert.equal(choose({ amenity: "ice_cream" }).stock[0], "scoops");
  assert.equal(choose({ amenity: "cafe", cuisine: "coffee_shop" }).stock[0], "espresso");
  assert.equal(choose({ amenity: "cafe", shop: "bakery", name: "Sample" }).family, "bakery");
  const names = Array.from({ length: 64 }, (_, j) => "Courtyard " + j);
  const choices = names.map((n) => eat("chinese", n).stock[0]);
  assert.ok(new Set(choices).size >= 3);
  assert.deepEqual(
    choices,
    names.map((n) => eat("chinese", n).stock[0]),
  );
});

test("specialty fixtures reflect the trade and distinguish kitchen food from retail cases", () => {
  const shop = (tags) => tenants(fit(tags, []))[0];
  for (const [tags, part] of [
    [{ shop: "car_repair" }, "motors"],
    [{ shop: "tyres" }, "motors"],
    [{ shop: "storage_rental" }, "storage"],
    [{ office: "estate_agent" }, "listings"],
    [{ amenity: "cinema" }, "cinema"],
    [{ leisure: "amusement_arcade" }, "arcade"],
    [{ shop: "tattoo" }, "tattoo"],
    [{ shop: "perfumery" }, "beauty"],
    [{ shop: "massage" }, "spa"],
    [{ shop: "beauty", beauty: "spa;massage" }, "spa"],
    [{ leisure: "fitness_centre", sport: "yoga" }, "yoga"],
    [{ shop: "cannabis" }, "herbal"],
    [{ shop: "tobacco" }, "humidor"],
    [{ shop: "paint" }, "paint"],
    [{ shop: "kitchen" }, "kitchen"],
    [{ shop: "musical_instrument" }, "guitar"],
    [{ shop: "toys" }, "toys"],
    [{ shop: "bag" }, "luggage"],
    [{ craft: "tailor" }, "tailor"],
    [{ shop: "fabric" }, "rolls"],
    [{ shop: "clothes", clothes: "wedding" }, "tailor"],
    [{ shop: "bed" }, "linens"],
    [{ amenity: "restaurant", cuisine: "seafood" }, "catch"],
    [{ shop: "seafood" }, "fresh"],
    [{ amenity: "restaurant", cuisine: "regional;barbecue" }, "grill"],
    [{ amenity: "fast_food", cuisine: "chicken" }, "rotisserie"],
    [{ shop: "cheese" }, "cheese"],
    [{ shop: "confectionery" }, "sweets"],
    [{ shop: "yes", name: "The Guitar Workshop" }, "guitar"],
    [{ shop: "yes", name: "Sample Tattoo Studio" }, "tattoo"],
    [{ shop: "books", name: "The Guitar Workshop" }, "books"],
    [{ office: "yes", name: "Sample Books" }, "reception"],
    [{ amenity: "restaurant", name: "Sample Smokehouse" }, "grill"],
    [{ amenity: "restaurant", name: "A Burger Stand", cuisine: "fish_and_chips" }, "catch"],
    [{ amenity: "restaurant", cuisine: "sushi;seafood" }, "sushi"],
    [{ shop: "clothes", clothes: "children;men" }, "clothing0"],
    [{ shop: "yes", name: "Sweets", disused: "no" }, "sweets"],
  ]) {
    const result = shop(tags);
    assert.equal(result.stock[0], part, JSON.stringify(tags));
    assert.equal(new Set(result.stock).size, result.stock.length);
    assert.ok(result.stock.length <= 4);
  }
});

test("specific services and recreation venues get the right shared counter", () => {
  for (const [tags, key] of [
    [{ healthcare: "alternative" }, "consult"],
    [{ healthcare: "psychotherapist" }, "consult"],
    [{ amenity: "music_school" }, "guitar"],
    [{ amenity: "arts_centre" }, "gallery"],
    [{ craft: "photographer" }, "portraits"],
    [{ shop: "ticket" }, "booth"],
    [{ shop: "copyshop" }, "paper"],
    [{ office: "travel_agent" }, "listings"],
    [{ shop: "department_store" }, "tailor"],
    [{ shop: "vacuum_cleaner" }, "workbench"],
    [{ shop: "kiosk" }, "grocery0"],
    [{ tourism: "apartment" }, "lodging"],
    [{ craft: "brewery" }, "bottles"],
    [{ amenity: "vending_machine" }, "none"],
  ]) {
    const object = fit(tags, []);
    const result = object && tenants(object)[0];
    assert.equal(result?.stock[0] ?? "none", key, JSON.stringify(tags));
  }
});

test("specialist shops and service counters use distinctive, reusable fixtures", () => {
  for (const [tags, key] of [
    [{ shop: "bicycle" }, "bicycle"],
    [{ shop: "computer" }, "computers"],
    [{ shop: "art" }, "gallery"],
    [{ tourism: "gallery" }, "gallery"],
    [{ craft: "pottery" }, "pottery"],
    [{ shop: "furniture" }, "sofa"],
    [{ shop: "pet" }, "pet"],
    [{ amenity: "dentist" }, "clinic"],
    [{ tourism: "hotel" }, "lodging"],
    [{ amenity: "post_office" }, "mail"],
    [{ amenity: "bar", name: "Blue Billiards" }, "billiards"],
    [{ office: "architect" }, "drafts"],
    [{ shop: "music" }, "records"],
  ])
    assert.equal(tenants(fit(tags, []))[0].stock[0], key);
});

test("keep the mapped spelling, and a second mapped writing system where available", () => {
  const sign = (tags) => tenants(fit({ shop: "books", ...tags }, []))[0];
  const original = "Petals & Tea";
  const extra = "小店";
  assert.deepEqual(sign({ name: original, "name:zh": extra }).secondary, extra);
  assert.equal(sign({ name: extra, "name:en": original }).secondary, original);
  assert.equal(sign({ name: extra + " " + original, "name:zh": extra }).secondary, undefined);
  assert.equal(sign({ name: original, "name:fr": "Fleurs" }).secondary, undefined);
  assert.equal(sign({ name: original, brand: "Other" }).secondary, undefined);
  assert.equal(sign({ official_name: original }).name, original);
  assert.equal(sign({ "name:ko": "가게" }).name, "가게");
  assert.equal(sign({ name: original, "name:bn": "ফুল" }).secondary, "ফুল");
  assert.equal(sign({ "name:etymology": "Flower" }).name, "");
});

test("indoor services, cultural venues and trade subtypes select their own reusable displays", () => {
  for (const [tags, key] of [
    [{ amenity: "clinic" }, "waiting"],
    [{ amenity: "doctors", healthcare: "doctor", "healthcare:speciality": "dentistry" }, "clinic"],
    [{ healthcare: "dentist" }, "clinic"],
    [{ amenity: "veterinary" }, "vet"],
    [{ healthcare: "alternative", "healthcare:speciality": "chiropractic" }, "rehab"],
    [{ healthcare: "alternative", "healthcare:speciality": "acupuncture" }, "rehab"],
    [{ healthcare: "physiotherapist" }, "rehab"],
    [{ amenity: "clinic", healthcare: "physiotherapist" }, "rehab"],
    [{ healthcare: "psychotherapist" }, "consult"],
    [{ office: "lawyer" }, "archive"],
    [{ office: "architect" }, "drafts"],
    [{ office: "coworking" }, "shared"],
    [{ office: "company" }, "desks"],
    [{ amenity: "language_school" }, "classroom"],
    [{ amenity: "prep_school" }, "classroom"],
    [{ amenity: "childcare" }, "playroom"],
    [{ amenity: "dojo" }, "sparring"],
    [{ craft: "photographer" }, "portraits"],
    [{ amenity: "studio", studio: "photography" }, "portraits"],
    [{ amenity: "studio", studio: "audio" }, "session"],
    [{ tourism: "museum" }, "exhibit"],
    [{ amenity: "theatre" }, "playbills"],
    [{ leisure: "escape_game" }, "curio"],
    [{ amenity: "nightclub" }, "nightlife"],
    [{ amenity: "pub" }, "pumps"],
    [{ amenity: "bar", microbrewery: "yes" }, "pumps"],
    [{ shop: "esoteric" }, "curio"],
    [{ shop: "ticket" }, "booth"],
    [{ shop: "gift" }, "postcards"],
    [{ shop: "souvenirs" }, "postcards"],
    [{ craft: "printer" }, "press"],
    [{ shop: "trade" }, "workbench"],
    [{ shop: "flooring" }, "rolls"],
    [{ shop: "rental", rental: "bicycle" }, "bicycle"],
    [{ shop: "convenience" }, "coldcase"],
    [{ amenity: "fuel", shop: "convenience" }, "coldcase"],
    [{ amenity: "cafe", cuisine: "breakfast;pancake" }, "brunch"],
    [{ amenity: "restaurant", cuisine: "korean" }, "banchan"],
    [{ amenity: "restaurant", cuisine: "chinese;hotpot" }, "simmer"],
    [{ amenity: "fast_food", cuisine: "kebab" }, "spit"],
    [{ amenity: "restaurant", cuisine: "salad" }, "salad"],
    [{ amenity: "cafe", name: "West Espresso Bar" }, "espresso"],
    [{ amenity: "restaurant", cuisine: "noodles", name: "The Brunch Club" }, "noodles"],
  ]) {
    const result = tenants(fit({ ...tags, name: tags.name ?? "Sample" }, []))[0];
    assert.equal(result.stock[0], key, JSON.stringify(tags));
    assert.equal(result.name, tags.name ?? "Sample");
    assert.ok(result.stock.length <= 4);
    assert.equal(new Set(result.stock).size, result.stock.length);
  }
});

test("a venue shows what patrons can see from the street", () => {
  const expected = [
    [{ amenity: "nightclub" }, "nightlife"],
    [{ amenity: "theatre" }, "playbills"],
    [{ amenity: "events_venue" }, "flyers"],
    [{ amenity: "studio", studio: "audio" }, "session"],
    [{ amenity: "studio", studio: "photography" }, "portraits"],
    [{ shop: "camera" }, "camera"],
    [{ shop: "books" }, "books"],
  ];
  for (const [tags, main] of expected) {
    const result = tenants(fit({ ...tags, name: "Sample" }, []))[0];
    assert.equal(result?.stock[0], main, JSON.stringify(tags));
    assert.ok(result.stock.every((k) => !["stage", "decks"].includes(k)));
  }
});

test("dock networks and outdoor facilities never put an indoor shop in the nearby building", () => {
  const pick = (tags) => tenantsIn([store(1, 2, 3, { name: "Example", ...tags })])(lot.outline, lot.map_id, {});
  for (const tags of [
    { amenity: "bicycle_rental", bicycle_rental: "docking_station" },
    { amenity: "bicycle_rental", network: "hire", operator: "Example" },
    { amenity: "bicycle_rental", bicycle_rental: "dropoff_point" },
    { amenity: "marketplace", outdoor: "yes" },
    { leisure: "sports_centre", sport: "tennis", location: "outdoor" },
    { tourism: "museum", museum: "open_air" },
    { amenity: "childcare", disused: "yes" },
  ])
    assert.equal(pick(tags).length, 0, JSON.stringify(tags));
  for (const tags of [
    { shop: "bicycle", amenity: "bicycle_rental", network: "hire" },
    { amenity: "bicycle_rental", bicycle_rental: "shop", network: "hire" },
    { leisure: "sports_centre", sport: "tennis", indoor: "yes" },
    { amenity: "marketplace", indoor: "yes" },
    { amenity: "restaurant", outdoor_seating: "yes" },
  ])
    assert.equal(pick(tags).length, 1, JSON.stringify(tags));
});

test("an indoor service at a single isolated wall has the same placement rules as retail", () => {
  const host = { source_key: "w10", area: [[lot.outline]], tags: { building: "yes" } };
  const applied = (tags) =>
    tenantsIn([host, store(2, 9.25, 4, { name: "Sample", ...tags })])(lot.outline, host.source_key, host.tags);
  for (const tags of [
    { amenity: "veterinary" },
    { tourism: "gallery" },
    { leisure: "fitness_centre" },
    { leisure: "escape_game" },
  ]) {
    assert.equal(applied(tags).length, 1);
    assert.equal(applied({ ...tags, location: "outdoor" }).length, 0);
  }
  for (const tags of [
    { leisure: "sports_centre" },
    { amenity: "fuel" },
    { amenity: "bicycle_rental" },
    { amenity: "marketplace" },
  ])
    assert.equal(applied(tags).length, 0);
});

test("a shared lobby keeps crowded ground-floor shops and upper suites in the building", () => {
  const market = store(2, 5, 1, { shop: "greengrocer", name: "Fresh", level: "0;1" });
  const overflow = Array.from({ length: 48 }, (_, n) =>
    store(3 + n, 1 + (n % 7), 5, {
      office: "company",
      name: "Office " + n,
      level: n < 12 ? undefined : String(1 + (n % 2)),
    }),
  );
  const basement = store(51, 3, 4, { shop: "music", level: "-1", name: "Below" });
  const records = [market, ...overflow, basement, tenant];
  const result = fit({}, records);
  assert.ok(result);
  assert.deepEqual(fit({}, records.toReversed()), result);
  const [front] = result.facade.volumes[0].fronts;
  assert.deepEqual(
    front.shops.map((s) => s.tenant.name),
    ["Sample & Co.", "Fresh"],
  );
  assert.ok(front.end - front.shops.at(-1).end >= 2.4);
  assert.equal(front.suites.length, 49);
  assert.equal(front.suites.find((s) => s.tenant.name === "Below").level, -1);
  assert.equal(new Set(front.suites.map((s) => s.tenant.name)).size, 49);
  const broken = structuredClone(result.facade);
  broken.volumes[0].fronts[0].shops.at(-1).end = front.end;
  assert.throws(() => checkFacade(broken), /facade/);
  const missing = structuredClone(result.facade);
  delete missing.volumes[0].fronts[0].suites[0].tenant.stock;
  assert.throws(() => checkFacade(missing), /facade/);
  const invalid = structuredClone(result.facade);
  invalid.volumes[0].fronts[0].suites[0].level = "up";
  assert.throws(() => checkFacade(invalid), /facade/);
});

test("a level or room is a reason to share an entry, never to discard an active establishment", () => {
  const items = [
    { shop: "books", name: "High", level: "2-4" },
    { shop: "art", name: "Room", indoor: "room" },
    { office: "lawyer", name: "Entry", level: "-1-1" },
    { shop: "no", name: "None" },
    { office: "company", name: "Closed", disused: "yes" },
    { amenity: "cafe", name: "Loft", level: "1.5" },
  ].map((tags, i) => store(i + 1, 4, 5, tags));
  const result = fit({}, items);
  const [front] = result.facade.volumes[0].fronts;
  assert.deepEqual(
    front.shops.map((s) => s.tenant.name),
    ["Entry"],
  );
  assert.deepEqual(Object.fromEntries(front.suites.map((s) => [s.tenant.name, s.level])), {
    High: 2,
    Room: null,
    Loft: 1.5,
  });
  assert.deepEqual(structure(result.facade), structure(fit({}, [tenant]).facade));
});

test("a duplicate area contributes its cuisine and second script without mutating input", () => {
  const name = "Shared Hall";
  const area = {
    source_key: "w91",
    tags: { name, amenity: "restaurant", cuisine: "thai", "name:zh": "小店" },
    area: [
      [
        [
          [0, 0],
          [5, 0],
          [5, 6],
          [0, 6],
          [0, 0],
        ],
      ],
    ],
  };
  const point = store(1, 2, 2, { name, amenity: "restaurant" });
  const items = [area, point],
    original = structuredClone(items);
  const a = fit({}, items);
  assert.equal(tenants(a).length, 1);
  assert.deepEqual(tenants(a)[0].stock[0], "thai");
  assert.equal(tenants(a)[0].secondary, "小店");
  assert.deepEqual(original, items);
  assert.deepEqual(a, fit({}, items.toReversed()));
});

test("each footprint loop has a nonzero closing wall", () => {
  const f = fit({}).facade;
  const bad = {
    ...f.volumes[0],
    outline: [...f.volumes[0].outline, f.volumes[0].outline[0], [3, 2], [1, 2], [1, 4], [3, 4]],
    holes: [5],
    roof: [0, 1, 5, 0, 5, 6, 1, 2, 8, 1, 8, 5, 2, 3, 7, 2, 7, 8, 3, 0, 6, 3, 6, 7],
  };
  assert.throws(() => checkFacade({ ...f, volumes: [bad] }), /facade/);
});

test("a curved row of narrow walls takes one entrance and turns the window display around both sides", () => {
  const curved = {
    ...lot,
    outline: [
      [0, 1.8],
      [1.3, 0.85],
      [2.7, 0.25],
      [4.2, 0],
      [5.7, 0.23],
      [7.1, 0.82],
      [8.4, 1.8],
      [8.4, 9],
      [0, 9],
    ],
  };
  const walls = curved.outline.map((_, i) => ({ kind: i < 6 ? "street" : "party", party: [] }));
  const result = fit({}, [store(1, 4, 2, { shop: "books", name: "Pages" })], curved, walls);
  assert.ok(result);
  const { fronts } = result.facade.volumes[0];
  assert.equal(fronts.length, 6);
  assert.equal(tenants(result).length, 1);
  const main = fronts.findIndex((f) => f.shops.length);
  for (const [i, front] of fronts.entries()) {
    assert.equal(front.depth, 0.48);
    assert.ok(front.end - front.start > 0.85);
    if (i !== main) assert.deepEqual(front.display, [main, 0]);
  }
  for (const invalid of [[main, 3], [-1, 0], [main], [main, 0.5]]) {
    const bad = structuredClone(result.facade);
    bad.volumes[0].fronts.find((f) => f.display).display = invalid;
    assert.throws(() => checkFacade(bad), /facade/);
  }
  const copy = structuredClone(result.facade);
  copy.volumes[0].fronts[main].display = [main, 0];
  assert.throws(() => checkFacade(copy), /facade/);
});

test("a side display reuses the nearest corner tenant without a second entrance or a second name", () => {
  const edges = [faces[0], faces[0], faces[2], faces[3]];
  const items = [store(1, 2, 1, { shop: "books", name: "Pages" }), store(2, 6.4, 1, { shop: "tea", name: "Tea" })];
  const result = fit({}, items, lot, edges);
  const { fronts } = result.facade.volumes[0];
  const display = fronts.find((f) => !f.shops.length);
  assert.ok(display.display);
  const [i, j] = display.display;
  assert.equal(fronts[i].shops[j].tenant.name, "Tea");
  assert.equal(JSON.stringify(result.facade).match(/"Tea"/gu).length, 1);
  assert.deepEqual(result, fit({}, items.toReversed(), lot, edges));
  const back = fit({}, items, lot, [faces[0], faces[1], faces[0], faces[3]]);
  assert.equal(back.facade.volumes[0].fronts.find((f) => !f.shops.length).display, undefined);
});

test("a directory alone never creates invented street merchandise for an upstairs tenant", () => {
  const edges = [faces[0], faces[0], faces[2], faces[3]];
  const result = fit({}, [store(1, 3, 1, { office: "lawyer", level: "3" })], lot, edges);
  assert.equal(result.facade.volumes[0].fronts.flatMap((f) => f.suites).length, 1);
  assert.ok(result.facade.volumes[0].fronts.every((f) => f.depth > 0 && f.display === undefined));
});

test("one building keeps each mapped slab, the passage below the link and both doors", () => {
  const box = (x, width, bottom, top) => ({
    outline: [
      [x, 0],
      [x + width, 0],
      [x + width, 12],
      [x, 12],
    ],
    faces,
    bottom,
    top,
  });
  const parts = [box(0, 3, -0.25, 5), box(6, 3, -0.25, 5), box(0, 9, 5, 10), box(2, 5, 10, 164)];
  const people = tenantsIn([tenant, store(2, 8, 1, { shop: "books", name: "Books" })]);
  const { facade } = plan({ ...lot, levels: 46 }, parts, {}, people(lot.outline, lot.map_id, {}), () => 0);
  assert.equal(facade.floors, 46);
  const { volumes } = facade;
  assert.deepEqual(
    volumes.map((v) => [v.bottom, v.top]),
    parts.map((v) => [v.bottom, v.top]),
  );
  assert.deepEqual(
    volumes.map((v) => v.fronts.flatMap((f) => f.shops.map((s) => s.tenant.name))),
    [["Sample & Co."], ["Books"], [], []],
  );
  assert.equal(volumes[2].windows.length, 1);
  assert.equal(volumes[1].outline[0][0] - volumes[0].outline[1][0], 3);
  assert.equal(volumes[3].outline[1][0] - volumes[3].outline[0][0], 5);
  for (const change of [{ bottom: 6 }, { top: 0 }, { outline: [] }, { windows: [0, 0] }, { windows: [4] }, { sides: [{ edge: 0, foot: 0 }] }, { sides: [{ edge: 4, foot: 0 }] }]) {
    assert.throws(() => checkFacade({ ...facade, volumes: [{ ...volumes[0], ...change }] }), /facade/);
  }
  assert.throws(() => checkFacade({ ...facade, volumes: [{ ...volumes[2], fronts: volumes[0].fronts }] }), /facade/);
});

test("a shop fills the public portion of a wall, never its party wall", () => {
  const result = fit({}, [tenant], lot, [{ ...faces[0], party: [{ from: 5.5, to: 9 }] }, ...faces.slice(1)]);
  assert.ok(result);
  const v = result.facade.volumes[0];
  assert.equal(v.fronts.length, 1);
  assert.equal(v.fronts[0].end, 5.5);
  assert.equal(v.outline[1][0] - v.outline[0][0], 5.5);
});

test("the wall survey sees the public half of a partially shared run", async () => {
  const { streetFaces } = await import("../pipeline/lib/look-facade.mjs");
  const context = {
    neighbours: [
      {
        id: "w85",
        outline: [
          [6, -8],
          [9, -8],
          [9, 0],
          [6, 0],
        ],
        top_m: 7,
      },
    ],
    streets: [
      {
        id: "w218",
        line: [
          [-5, -12],
          [18, -12],
        ],
      },
    ],
  };
  const result = streetFaces({ ...lot, ...context }, 0, 10);
  assert.deepEqual(result[0].streets, ["w218"]);
  assert.deepEqual(
    result[0].party.map(({ from, to }) => [from, to]),
    [[6, 9]],
  );
  assert.equal(result[2].kind, "side");
  const shop = fit({}, [tenant], lot, result);
  assert.equal(shop.facade.volumes[0].fronts[0].end, 6);
});

test("a rising sidewalk keeps the downhill entrance with full headroom", () => {
  const m = { ...lot, height: { m: 3.7 }, levels: 1 };
  const slope = facadeFor(m, faces, {}, tenantsIn([tenant]), (x) => 0.4 * x);
  assert.ok(slope);
  const volume = slope.facade.volumes[0];
  const [front] = volume.fronts;
  assert.equal(front.shops[0].tenant.name, tenant.tags.name);
  assert.ok(front.end >= 2.9 && front.end <= 3.126);
  assert.ok(front.grade.every((z) => z <= volume.top - 2.45));
  assert.equal(Math.max(...volume.outline.map((p) => p[0])) - Math.min(...volume.outline.map((p) => p[0])), 9);
  assert.equal(
    facadeFor(m, faces, {}, tenantsIn([tenant]), () => 1.8),
    null,
  );
});

test("a shallow recess fits a normal doorway between short curved display panes", () => {
  const m = {
    ...lot,
    outline: [
      [0, 1],
      [1, 0],
      [2.3, 0],
      [3.3, 1],
      [3.3, 8],
      [0, 8],
    ],
  };
  const walls = [faces[0], faces[0], faces[0], ...faces.slice(1)];
  const item = store(1, 1.6, 1, { shop: "laundry", name: "Wash" });
  const fitted = fit({}, [item], m, walls);
  assert.ok(fitted);
  const [front] = fitted.facade.volumes[0].fronts.filter((f) => f.shops.length);
  assert.ok(front.end - front.start >= 1.06);
  assert.ok(front.depth < 0.48);
  assert.equal(tenants(fitted).length, 1);
});

test("businesses on fully contained outlines and mapped parts belong to the surviving building exactly once", () => {
  const host = { source_key: "w33", area: [[lot.outline]], tags: { building: "yes" } };
  const small = {
    source_key: "w35",
    area: [
      [
        [
          [2, 1],
          [5, 1],
          [5, 3],
          [2, 3],
        ],
      ],
    ],
    tags: { building: "yes", office: "company", name: "Studio" },
  };
  const part = {
    source_key: "w80",
    area: [
      [
        [
          [7, 1],
          [8, 1],
          [8, 5],
          [7, 5],
        ],
      ],
    ],
    tags: { "building:part": "yes", shop: "gift", name: "Twine" },
  };
  const point = store(2, 3, 2, { shop: "bakery", name: "Bread" });
  const layers = {
    partsNotDrawn: new Map([["w80", { host: "w33" }]]),
    overlaps: {
      left: new Map([["w35", { pieces: 0 }]]),
      clips: [{ small: "w35", large: "w33", area_m2: 6, small_m2: 6, large_m2: 108 }],
    },
  };
  for (const records of [
    [host, small, part, point],
    [point, part, small, host],
  ]) {
    const pick = tenantsIn(records, layers);
    const shops = pick(lot.outline, host.source_key, host.tags);
    assert.deepEqual(shops.map((s) => s.tenant.name).sort(), ["Bread", "Studio", "Twine"]);
    assert.equal(pick(small.area[0][0], small.source_key, small.tags).length, 0);
  }
  const pick = tenantsIn([host, small, point], {
    overlaps: { ...layers.overlaps, left: new Map([["w35", { pieces: 1 }]]) },
  });
  assert.equal(pick(lot.outline, host.source_key, host.tags).length, 0);
});

test("a unique nearby full address can locate a misplaced point without guessing across an alley", () => {
  const address = { "addr:street": "Sample Road", "addr:housenumber": "8B" };
  const host = { source_key: "w33", area: [[lot.outline]], tags: { building: "yes", ...address } };
  const other = { ...host, source_key: "w34", area: [[lot.outline.map(([x, y]) => [x + 11, y])]] };
  const point = store(7, 10, 2, { shop: "books", name: "Bound", ...address });
  const inFirst = (rows) => tenantsIn(rows)(lot.outline, host.source_key, host.tags);
  assert.deepEqual(
    inFirst([host, point]).map((s) => s.tenant.name),
    ["Bound"],
  );
  assert.equal(inFirst([host, other, point]).length, 0);
  assert.equal(inFirst([host, { ...point, point: [10, 95] }]).length, 0);
  assert.equal(inFirst([host, { ...point, tags: { ...point.tags, "addr:housenumber": "9" } }]).length, 0);
  assert.equal(inFirst([host, { ...point, tags: { shop: "books" } }]).length, 0);
  assert.equal(
    inFirst([
      host,
      { ...point, point: [10, 5] },
      {
        source_key: "w36",
        line: [
          [9.5, -1],
          [9.5, 14],
        ],
        tags: { highway: "residential" },
      },
    ]).length,
    0,
  );
});

test("known ground floor tags outrank suite hints and unnumbered office suites use the directory", () => {
  const tags = [
    { shop: "gift", "addr:floor": "0" },
    { shop: "tea", "addr:floor": "G" },
    { office: "lawyer", "addr:unit": "804" },
    { healthcare: "doctor", "addr:suite": "34" },
    { office: "company", level: "0", "addr:unit": "122" },
    { shop: "bakery", "addr:unit": "2" },
  ];
  const people = tags.map((t, i) => store(i + 1, 1 + i, 2, t));
  const picked = tenantsIn(people)(lot.outline, lot.map_id, {});
  assert.deepEqual(
    picked.map((s) => s.level),
    [0, 0, null, null, 0, 0],
  );
});

test("a city block keeps its paint seed around corners, over tile seams and past dead ends", async () => {
  const { streetBlocks } = await import("../pipeline/lib/street-blocks.mjs");
  const street = (id, line, highway = "residential") => ({ source_key: "w" + id, line, tags: { highway } });
  const lines = [
    street(11, [
      [-60, 0],
      [0, 0],
      [40, 0],
      [120, 0],
      [220, 0],
    ]),
    street(12, [
      [0, 90],
      [120, 90],
      [220, 90],
    ]),
    ...[0, 120, 220].map((x, k) =>
      street(13 + k, [
        [x, 0],
        [x, 90],
      ]),
    ),
    street(16, [
      [40, 0],
      [40, 75],
    ]),
    street(
      17,
      [
        [40, 75],
        [40, 90],
      ],
      "service",
    ),
  ];
  const pick = streetBlocks(lines);
  const first = pick([4, 10]);
  assert.ok(Number.isInteger(first));
  assert.equal(pick([115, 70]), first);
  assert.equal(pick([15, 88]), first);
  assert.notEqual(pick([128, 4]), first);
  assert.equal(pick([246, 50]), undefined);
  const reverse = streetBlocks(lines.map((s) => ({ ...s, line: [...s.line].reverse() })).reverse());
  assert.equal(reverse([56, 8]), first);
  assert.equal(reverse([133, 30]), pick([133, 30]));
});

test("paint comes from the block or its bordering street, never a tenant or a building id", () => {
  const next = { ...lot, map_id: "w92" };
  const onBlock = (m, block, tags = tenant.tags) => fit({}, [{ ...tenant, tags }], { ...m, block });
  const a = onBlock(lot, 0),
    b = onBlock(next, 0, { shop: "furniture" }),
    c = onBlock(next, 5001);
  assert.equal(a.facade.block, 0);
  assert.equal(b.facade.block, 0);
  assert.equal(c.facade.block, 5001);
  const road = [{ ...faces[0], streets: ["w503"] }, ...faces.slice(1)];
  const noBlock = fit({}, [tenant], lot, road);
  assert.ok(Number.isInteger(noBlock.facade.block));
  assert.equal(noBlock.facade.block, fit({}, [tenant], next, road).facade.block);
  assert.throws(() => checkFacade({ ...a.facade, block: -1 }), /facade/);
});

test("a drawn runtime frontage keeps an earlier inference failure out of the box count", async () => {
  const { buildBuildings } = await import("../pipeline/steps/build-buildings.mjs");
  const object = fit({});
  const key = lot.map_id;
  const feature = { source_key: key };
  const result = buildBuildings({
    site: {},
    world: {},
    plans: {},
    decks: {},
    files: { fileBuildings: new Map() },
    layers: { allBuildings: [{ feature, footprint: [[lot.outline]] }] },
    shapes: {
      boxOf: new Map([[key, {}]]),
      worldAt: (p) => p,
      pieceList: [],
      inferredRefused: [
        { key, why: "too many triangles" },
        { key: "w19", why: "footprint" },
      ],
      facadeForRecord: () => ({ object, count: 1 }),
    },
    quarterRecords: new Map([["owner", [feature]]]),
  });
  assert.deepEqual(result.inferredRefused, [{ key: "w19", why: "footprint" }]);
  assert.equal(result.inferredEntries[0].earlier_refusal, "too many triangles");
  assert.deepEqual(result.establishments, { matched: 1, placed: 1, shared: 0, skipped: [] });
});

test("known masonry styles survive setbacks, tenant changes and opening dates", () => {
  const m = { ...lot, levels: 17, height: { m: 63 } };
  for (const [value, expected] of [
    ["art_deco", "deco"],
    ["Art Deco", "deco"],
    ["beaux-arts", "classical"],
    ["Italianate", "classical"],
    ["neoclassical", "classical"],
    ["queen_anne", "victorian"],
    ["international_style", "modern"],
  ]) {
    for (const shop of ["bakery", "books"]) {
      const tags = { shop, start_date: "2012", "building:architecture": value };
      const { facade } = fit(tags, [], m);
      assert.equal(facade.style, expected, value);
    }
  }
  const tags = { "building:style": "art_deco", "building:facade:material": "limestone" };
  assert.equal(fit(tags, [tenant], m).facade.finish, "plaster");
  assert.equal(fit({ "building:material": "glass" }, [tenant], m).facade.style, "modern");
  assert.equal(fit({ "building:material": "brick" }, [tenant], m).facade.style, "commercial");
});

test("unmarked mid-rise envelopes allow masonry and glazed elevations independently of any shop", () => {
  const kinds = new Set();
  for (let i = 1; i <= 40; i++) {
    const m = { ...lot, map_id: "w" + i, levels: 9, height: { m: 33 } };
    const open = fit({}, [tenant], m).facade;
    const retail = fit({ shop: "electronics", start_date: "2024" }, [], m).facade;
    assert.equal(open.style, retail.style);
    assert.equal(open.finish, retail.finish);
    kinds.add(open.style);
  }
  for (const s of ["commercial", "modern", "classical"]) assert.ok(kinds.has(s), s);
});

test("a single unit number in a building's address list can locate a shop but a partial match cannot", () => {
  const host = {
    source_key: "w33",
    area: [[lot.outline]],
    tags: { building: "retail", "addr:street": "Test Road", "addr:housenumber": "7; 9B;11" },
  };
  const other = { ...host, source_key: "w34", area: [[lot.outline.map(([x, y]) => [x + 12, y])]] };
  const at = (number, extra = []) => {
    const point = store(7, 10.15, 3, {
      shop: "gift",
      name: "Parcel",
      "addr:street": "test road",
      "addr:housenumber": number,
    });
    return tenantsIn([host, point, ...extra])(lot.outline, host.source_key, host.tags);
  };
  assert.equal(at("9b").length, 1);
  for (const invalid of ["9", "1", "17", "9b;17"]) assert.equal(at(invalid).length, 0);
  assert.equal(at("9b", [other]).length, 0);
  const alley = {
    source_key: "w41",
    line: [
      [9.7, 0],
      [9.7, 12],
    ],
    tags: { highway: "service" },
  };
  assert.equal(at("9b", [alley]).length, 0);
});

test("a named point at an isolated shop wall fits only across a tiny unobstructed map gap", () => {
  const host = {
    source_key: "w33",
    area: [[lot.outline]],
    tags: { building: "yes", "addr:street": "Example Ave", "addr:housenumber": "17" },
  };
  const point = store(9, 9.28, 3, { shop: "books", name: "Page" });
  const placed = (p = point, extra = [], b = host) =>
    tenantsIn([b, p, ...extra])(lot.outline, host.source_key, b.tags).length;
  assert.equal(placed(), 1);
  assert.equal(placed({ ...point, point: [9.9, 3] }), 0);
  for (const tags of [
    { shop: "books" },
    { amenity: "bicycle_rental", name: "Stand" },
    { shop: "books", name: "Page", "addr:housenumber": "18" },
    { shop: "books", name: "Page", "addr:street": "Another Way" },
  ]) {
    assert.equal(placed({ ...point, tags }), 0);
  }
  assert.equal(placed(point, [{ ...host, source_key: "w35", area: [[lot.outline.map(([x, y]) => [x + 10, y])]] }]), 0);
  assert.equal(
    placed(point, [
      {
        source_key: "w36",
        line: [
          [9.1, 0],
          [9.1, 12],
        ],
        tags: { highway: "service" },
      },
    ]),
    0,
  );
  const hole = [
    [3, 2],
    [3, 8],
    [8, 8],
    [8, 2],
  ];
  const courtyard = { ...host, area: [[lot.outline, hole]] };
  assert.equal(
    tenantsIn([courtyard, { ...point, point: [3.1, 4] }])(lot.outline, host.source_key, host.tags, [hole]).length,
    0,
  );
});

test("city wall surveys index the original context once and see pedestrian plazas", async () => {
  const { facadeSurvey, lookNeighbourhood } = await import("../pipeline/steps/shape-buildings.mjs");
  const { streetFaces } = await import("../pipeline/lib/look-facade.mjs");
  const { bounds } = await import("../pipeline/lib/geometry.mjs");
  const translated = (x) => [[lot.outline.map(([a, b]) => [a + x, b])]];
  let reads = 0;
  const buildings = [69, -69, 0, 69.01, -69.01, 31].map((delta, i) => ({
    feature: { source_key: "w" + (i + 1) },
    footprint: translated(delta),
    get drawn() {
      reads++;
      return this.footprint;
    },
  }));
  const target = buildings[2];
  const expected = buildings.filter((b) => b !== target && lookNeighbourhood(target.footprint)(bounds(b.drawn)));
  const polygon = [
    [-8, -15],
    [16, -15],
    [16, -3],
    [-8, -3],
    [-8, -15],
  ];
  const plaza = { source_key: "w42", tags: { highway: "pedestrian", area: "yes" }, area: [[polygon]] };
  const skip = [
    { access: "private" },
    { foot: "no" },
    { bridge: "yes" },
    { layer: "1" },
    { tunnel: "yes" },
    { indoor: "yes" },
    { highway: "footway" },
  ].map((t, i) => ({ ...plaza, source_key: "w" + (43 + i), tags: { ...plaza.tags, ...t } }));
  const distant = {
    source_key: "w51",
    tags: { highway: "residential" },
    line: [
      [30, 75],
      [50, 75],
    ],
  };
  const survey = facadeSurvey(buildings, [distant, ...skip, plaza]);
  const count = reads;
  for (let i = 0; i < 12; i++) {
    const { neighbours, streets } = survey.near(target);
    assert.deepEqual(neighbours, expected);
    assert.deepEqual(
      streets.map((v) => v.source_key),
      [plaza.source_key],
    );
    assert.equal(reads, count, "a query scanned the original building catalogue");
    const sides = streetFaces(
      { ...lot, neighbours: [], streets: streets.map((v) => ({ id: v.source_key, line: v.line })) },
      0,
      10,
    );
    assert.equal(sides[0].kind, "street");
    assert.equal(sides[2].kind, "side");
  }
});

async function fitLane(mapFeatures, pierDecks = [], descriptions = [], paint_shares) {
  const { centroid, rectangle } = await import("../pipeline/lib/geometry.mjs");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const { readAsDrawn } = await import("../pipeline/lib/passages.mjs");
  const { deckSurface } = await import("../pipeline/lib/pier-decks.mjs");
  const { shapeBuildings } = await import("../pipeline/steps/shape-buildings.mjs");
  const { recordBuildings } = await import("../pipeline/steps/record-buildings.mjs");
  const place = { origin: { lat: 1, lon: 2 }, paint_shares };
  const surface = { ...deckSurface({ top: 0 }), elevationAt: () => 0, evidence: "guess: flat terrain" };
  const clip = rectangle(-8, -18, 110, 26);
  const site = {
    place,
    projection: createProjection(place.origin),
    surface,
    surfaceOf: () => surface,
    mapFeatures,
    piers: { decks: pierDecks },
    clip,
  };
  const { plan, ruled, partsNotDrawn, partShapes, overlaps } = readAsDrawn(mapFeatures, clip);
  const layers = {
    allBuildings: ruled,
    buildings: ruled,
    partsNotDrawn,
    partShapes,
    overlaps,
    passagePlan: plan,
    all: { roads: [] },
    passageLines: new Map(),
    openingsPlanned: new Map(),
  };
  const world = {
    tree: { heightDeclarations: {} },
    heights: null,
    roofShapes: { entries: new Map() },
    roofChoices: new Map(),
    pieces: [],
  };
  const files = { fileBuildings: new Map() },
    decks = { ownerAt: (x) => (x < 60 ? { name: "lane" } : null) },
    dressed = [];
  for (const [key, overrides] of descriptions) {
    const { fitRecord } = await import("../pipeline/lib/look-facade.mjs");
    const { readLook } = await import("../pipeline/lib/look-file.mjs");
    const { look } = await import("./fixtures/look-outlines.mjs");
    const { feature, footprint, drawn } = ruled.find(({ feature }) => feature.source_key === key);
    const fit = fitRecord(footprint[0][0].slice(0, -1));
    const raw = look({ mapId: key, fit, overrides });
    const seen = readLook(raw, key);
    files.fileBuildings.set(key, {
      key,
      raw,
      look: seen,
      folder: key,
      tags: feature.tags,
      answers: seen.part.answers,
      footprint,
      drawn,
      middle: centroid(footprint),
      fit,
      members: [],
      ring: fit.ring,
      stands_on: "ground",
    });
  }
  const shapes = shapeBuildings({
    runtime: true,
    site,
    world,
    layers,
    files,
    decks,
    terrain: { nearSurface: surface },
    plans: { nearGridM: 1, groundHeight: surface.elevationAt },
    onDressed: (key) => dressed.push(key),
  });
  const records = recordBuildings({ site, layers, files, decks, shapes }).get("lane");
  const facades = records.map((record) => shapes.facadeForRecord(record));
  return { facades, dressed, files, records, layers, refused: shapes.inferredRefused };
}

test("the mapped shop fits the visible glass below the described storeys, leaving protected entrances and context alone", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const buildings = [0, 20, 40, 60].map((x, i) => ({
    source_key: "w" + (10 + i),
    area: rectangle(x, 0, x + 10, 12),
    tags: {
      building: "commercial",
      "building:levels": i === 2 ? "1" : "3",
      height: i === 2 ? "4.5" : "12",
      shop: "books",
      name: "Folio " + i,
    },
  }));
  const street = {
    source_key: "w1",
    line: [
      [-5, -7],
      [79, -7],
    ],
    tags: { highway: "residential" },
  };
  const descriptions = buildings.map(({ source_key }, i) => [
    source_key,
    { ground_frontage: { pick: i === 1 ? ["large_glazing", "vehicle_entry"] : ["large_glazing"] } },
  ]);
  const { facades, dressed, files, records, layers } = await fitLane([...buildings, street], [], descriptions);
  const file = (i) => files.fileBuildings.get(buildings[i].source_key);
  assert.deepEqual(
    dressed.sort(),
    buildings.map((b) => b.source_key),
  );
  assert.equal(facades[0]?.object?.facade?.floors, 1);
  const first = facades[0].object.facade.volumes[0];
  assert.equal(first.fronts.flatMap((f) => f.shops)[0].tenant.name, "Folio 0");
  // Refit from an existing mass and supplied ground, without the build's
  // file cache. This is the same contract a finished city can provide.
  const { facadeFitting, groundShop } = await import("../pipeline/steps/shape-buildings.mjs");
  const { plainRecord } = await import("../pipeline/steps/record-buildings.mjs");
  const fit = facadeFitting({
    mapFeatures: [...buildings, street],
    layers,
    allBuildings: layers.allBuildings,
    boxOf: () => ({}),
    topOf: (key) => records.find((r) => r.source_key === key)?.height_m ?? 12,
    fileOf: () => ({}),
    groundHeight: () => 0,
  });
  const source = plainRecord("w10", file(0).drawn, records[0]);
  const opening = groundShop(file(0).look, source, first.top);
  const context = fit.surroundings(layers.allBuildings.find((b) => b.feature.source_key === "w10"));
  assert.equal(fit.facadeForRecord(source, context).reason, "authored");
  assert.deepEqual(fit.facadeForRecord(opening.record, { ...context, shopBase: opening.shopBase }), facades[0]);
  assert.equal(groundShop(file(1).look, source, first.top), null);
  for (const flag of ["raised", "pier", "roof", "canopy", "near", "bands"])
    assert.equal(groundShop(file(0).look, { ...source, [flag]: true }, first.top), null, flag);
  assert.throws(() => groundShop(file(0).look, source, NaN), /w10.*ground row/);
  // The look's ceiling is on the millimetre grid. The survey height is continuous.
  const low = { ...source, height_m: 4.1238 };
  assert.equal(groundShop(file(0).look, low, 4.124).record.height_m, 3.574);
  assert.throws(() => groundShop(file(0).look, low, 4.125), /w10.*ground row/);
  const rows = file(0).generated.report.storeys;
  assert.equal(rows.length, 2);
  assert.equal(first.top, rows[0].z[0]);
  assert.deepEqual(
    rows.map((r) => r.z),
    file(3)
      .generated.report.storeys.slice(1)
      .map((r) => r.z),
  );
  assert.ok(records[0].look && records[0].surfaces.length, "distant tiles retain the complete painted mass");
  assert.equal(facades[1]?.reason, "authored");
  assert.equal(file(1).generated.report.storeys[0].z[0], 0);
  assert.equal(file(3).runtime, undefined);
  assert.deepEqual(file(0).surfaces, file(3).surfaces, "fitting a shop preserves the original distance colours");
  assert.ok(facades[2]?.object?.facade?.volumes[0].top < records[2].height_m, "a low shop retains its described roof");
  assert.equal(file(2).generated.report.storeys[0].z[0], facades[2].object.facade.volumes[0].top);
});

test("shops below sloping roofs preserve the measured cap, upper storeys and far colours", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const street = { source_key: "w1", line: [[-4, -7], [64, -7]], tags: { highway: "residential" } };
  const houses = ["gabled", "hipped", "skillion", "gabled"].map((shape, i) => ({
    source_key: "w" + (50 + i),
    area: rectangle(i * 14, 0, i * 14 + 9, 12),
    tags: {
      building: "yes",
      height: i === 3 ? "5.2" : "13",
      "building:levels": i === 3 ? "1" : "3",
      "roof:shape": shape,
    },
  }));
  const earlier = await fitLane([...houses, street]);
  const shops = houses.map((house, i) => ({ ...house, tags: { ...house.tags, shop: "books", name: "Paper and Ink " + i } }));
  const { facades, files, records, refused } = await fitLane([...shops, street]);
  assert.deepEqual(refused, []);
  for (const [i, { source_key: key }] of houses.entries()) {
    const file = files.fileBuildings.get(key);
    const previous = earlier.files.fileBuildings.get(key);
    assert.ok(file.inferred);
    assert.equal(file.gable.shape, houses[i].tags["roof:shape"]);
    const facade = facades[i]?.object?.facade;
    assert.ok(facade, key + " must have a shop");
    assert.equal(facade.floors, 1);
    const floor = facade.volumes[0];
    assert.equal(floor.fronts.flatMap((f) => f.shops)[0].tenant.name, "Paper and Ink " + i);
    // Static storeys retain a tenth of a millimetre. Tiles store heights in millimetres.
    assert.equal(Math.round(file.generated.report.storeys[0].z[0] * 1000), Math.round(floor.top * 1000));
    assert.ok(floor.top < records[i].height_m - file.gable.rise_m - 0.05);
    assert.deepEqual(records[i], earlier.records[i], "the painted mass at a distance stays whole");
    assert.deepEqual(file.gable, previous.gable);
    const cap = (f) => f.solids.near.positions.filter((p) => p[1] >= records[i].height_m - f.gable.rise_m);
    assert.ok(cap(file).length > 2);
    assert.deepEqual(cap(file), cap(previous));
    assert.equal(file.groundFit, facades[i]);
  }
});

test("a described wall gets siding only where siding was seen, and red brick only where the brick is not painted", () => {
  const finish = (material, colour) => describedFinish({ material, colour });
  assert.equal(finish("wood_siding", "white"), "chalk");
  assert.equal(finish("painted_smooth", "white"), "plaster");
  assert.equal(finish("stone_terracotta", "cream"), "plaster");
  assert.equal(finish("brick", "red_brick"), "brick");
  assert.equal(finish("brick", "white"), "plaster");
  assert.equal(finish("brick", "charcoal"), "slate");
});

test("a shop without a known wall finish takes it from the building above only when the map is silent", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const { zoned } = await import("./fixtures/look-outlines.mjs");
  const cases = [
    ["cream", "painted_smooth", undefined, "plaster"],
    ["green", "painted_smooth", undefined, "plaster"],
    ["charcoal", "smooth_panel", undefined, "slate"],
    ["white", "wood_siding", undefined, "chalk"],
    ["white", "painted_smooth", "metal", "slate"],
  ];
  const buildings = cases.map(([, , material], i) => ({
    source_key: "w" + (90 + i),
    area: rectangle(12 * i, 0, 12 * i + 10, 12),
    tags: {
      building: "commercial",
      ...(material ? { "building:facade:material": material } : {}),
      height: "12",
      "building:levels": "3",
      shop: "books",
      name: "The Bindery " + i,
    },
  }));
  const street = { source_key: "w1", line: [[-4, -7], [97, -7]], tags: { highway: "residential" } };
  const descriptions = cases.map(([tone, material], i) => [
    buildings[i].source_key,
    {
      ground_frontage: { pick: ["large_glazing"] },
      base_height: { pick: ["one_storey"], tall_ground_storey: false },
      wall_colour: zoned(tone, { base: "cannot_tell" }),
      wall_material: zoned(material, { base: "glass" }),
    },
  ]);
  const { facades } = await fitLane([...buildings, street], [], descriptions, { cream: 1, green: 1, white: 2 });
  assert.deepEqual(facades.map((f) => f.object.facade.finish), cases.map((c) => c[3]));
});

test("a glazed ground floor can share the upper facade finish and needs real headroom", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const { zoned } = await import("./fixtures/look-outlines.mjs");
  const buildings = [0, 20, 40].map((x, i) => ({
    source_key: "w" + (70 + i),
    area: rectangle(x, 0, x + 10, 12),
    tags: {
      building: "retail",
      "building:levels": i === 2 ? "1" : "3",
      height: i === 2 ? "2.6" : "12",
      shop: "shoes",
      name: "March",
    },
  }));
  const street = {
    source_key: "w1",
    line: [
      [-5, -7],
      [65, -7],
    ],
    tags: { highway: "residential" },
  };
  const descriptions = buildings.map(({ source_key }, i) => [
    source_key,
    {
      ground_frontage: { pick: ["large_glazing"] },
      ...(i === 0
        ? {
            base_height: { pick: ["no_distinct_base"] },
            wall_colour: zoned("red_brick"),
            wall_material: zoned("brick"),
          }
        : { wall_colour: zoned("black"), wall_material: zoned("smooth_panel") }),
    },
  ]);
  const { facades, files } = await fitLane([...buildings, street], [], descriptions);
  const [brick, dark, low] = facades;
  assert.equal(brick?.object?.facade?.finish, "brick");
  assert.equal(brick.object.facade.volumes[0].top, 4);
  assert.equal(dark.object.facade.finish, "slate");
  assert.equal(low.object, undefined);
  assert.equal(low.reason, "no safe street entrance");
  assert.equal(files.fileBuildings.get("w72").generated.report.storeys[0].z[0], 0);
});

test("a replacement takes both the storefront and its described upper walls, without removing the neighbour", async () => {
  const { readSwatchLibrary, tileMaterials } = await import("../pipeline/lib/swatch-library.mjs");
  const { PALETTE } = await import("../pipeline/lib/look-file.mjs");
  const { MATERIALS, tileStage } = await import("../pipeline/lib/tile-meshes.mjs");
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const { readTile } = await import("../pipeline/lib/glb-read.mjs");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const { tileAt } = await import("../pipeline/lib/quad-grid.mjs");
  const { replaceBuilding } = await import("../pipeline/lib/replace-building.mjs");
  const { LANDMARK } = await import("../pipeline/lib/structure-models.mjs");
  const { tileGlb, tileLinesMm } = await import("../pipeline/lib/tiles3d-write.mjs");
  const projection = createProjection({ lat: 12.0005, lon: 20.0005 });
  const materials = tileMaterials(MATERIALS, PALETTE, readSwatchLibrary(PALETTE));
  const tile = { L: 18, ...tileAt(18, ...projection.toLonLat([0, 0])) };
  const rectMm = tileLinesMm(tile.L, tile.x, tile.y, projection).map(Math.round);
  const shop = (source_key, x) => ({
    source_key,
    area: rectangle(x, 0, x + 10, 12),
    tags: { building: "commercial", "building:levels": "3", height: "12", shop: "books", name: "Quill" },
  });
  const street = {
    source_key: "w1",
    line: [
      [-5, -7],
      [45, -7],
    ],
    tags: { highway: "residential" },
  };
  const { files, facades, records } = await fitLane(
    [shop("w40", 0), shop("w41", 14), street],
    [],
    ["w40", "w41"].map((k) => [k, { ground_frontage: { pick: ["large_glazing"] } }]),
  );
  const parts = ["w40", "w41"].map((key) => files.fileBuildings.get(key).solids.near);
  const { withBuildings } = await import("../pipeline/lib/land-tiles.mjs");
  const ground = tileStage(
    { palette: [], vertices: [], triangles: [], barriers: [], decks: [], buildings: [], pieces: [], objects: [] },
    { level: 0, rect: rectMm, skirt_m: 1, name: "two storefronts" },
  );
  const stage = withBuildings(ground, rectMm, {
    pieces: parts,
    buildings: [],
    pads: [],
    objects: facades.map((f) => f.object),
  });
  const bytes = tileGlb(stage, { ...tile, rectMm, projection, materials });
  const keys = (read) =>
    [
      ...new Set(
        read
          .meshes()
          .filter((m) => m.kind === "pieces")
          .flatMap((m) => m.primitives.flatMap((p) => [...p.indices].map((i) => read.features[p.feature_ids[i]].key))),
      ),
    ].sort();
  assert.deepEqual(keys(readTile(bytes, tile)), ["w40", "w41"]);
  const { replacePlainWalls } = await import("../pipeline/lib/replace-building.mjs");
  const [firstShop, neighbour] = readTile(bytes, tile).json.asset.extras.objects;
  const full = structuredClone(firstShop);
  full.facade.volumes[0].top += 6;
  full.facade.floors += 2;
  const plain = replacePlainWalls(bytes, tile, new Map([["w40", { object: full }]]));
  const changed = readTile(plain, tile);
  assert.deepEqual(keys(changed), ["w41"]);
  assert.deepEqual(changed.json.asset.extras.objects, [full, neighbour]);
  assert.throws(() => replacePlainWalls(bytes, tile, new Map([["w42", { object: full }]])), /w42/);
  // With its own walls above the shop, and with all of them replaced by the shared front.
  for (const was of [bytes, plain]) {
    const replaced = replaceBuilding(
      was,
      tile,
      {
        key: "w40",
        facade: "ground",
        footprint: records[0].footprint,
        others: [records[1].footprint],
        lamps: [],
        stood: null,
        near: parts[0],
        object: {
          kind_index: LANDMARK.index,
          variant_index: 0,
          model_index: 0,
          flags: 0,
          heading: 0,
          scale: 1,
          position: [5, 0, -6],
        },
      },
      { projection, materials },
    );
    const read = readTile(replaced, tile);
    assert.deepEqual(keys(read), ["w41"]);
    assert.deepEqual(
      read.json.asset.extras.objects.map((x) => x.facade?.key ?? "landmark"),
      ["w41", "landmark"],
    );
  }
});

test("a fitted runtime building never generates discarded look geometry, context keeps its look", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const mapFeatures = [
    ...[0, 20, 40, 60].map((x, i) => ({
      source_key: "w" + (10 + i),
      area: rectangle(x, 0, x + 9, 12),
      tags: {
        building: i === 1 ? "apartments" : "yes",
        "building:levels": "3",
        ...(i === 0 || i === 3 ? { shop: "books", name: "Field Notes" } : {}),
      },
    })),
    {
      source_key: "w1",
      line: [
        [-5, -7],
        [79, -7],
      ],
      tags: { highway: "residential" },
    },
  ];
  const { facades, dressed, files } = await fitLane(mapFeatures);
  assert.deepEqual(
    facades.map((r) => r?.count),
    [1, 0, undefined],
  );
  assert.equal(tenants(facades[0].object)[0].name, "Field Notes");
  for (const r of facades.filter(Boolean)) assert.ok(r.object?.facade);
  assert.deepEqual(dressed, ["w12", "w13"]);
  for (const key of ["w10", "w11"]) assert.equal(files.fileBuildings.get(key)?.solids, undefined);
  for (const key of ["w12", "w13"]) assert.ok(files.fileBuildings.get(key)?.solids);
});

async function standAlongWalk({ tags, area, other = [], building = {} } = {}) {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const { pierDeck } = await import("../pipeline/lib/pier-decks.mjs");
  const features = [
    {
      source_key: "w7",
      tags: { building: "retail", shop: "books", name: "Paper Lane", ...building },
      area: rectangle(0, 0, 9, 12),
    },
    {
      source_key: "w1",
      tags: { highway: "footway", name: "The Walk", ...tags },
      line: [
        [-4, -4],
        [12, -4],
      ],
    },
    ...other,
  ];
  const decks = [];
  if (area) {
    const tags = { man_made: "pier", surface: "wood" };
    features.push({ source_key: "w99", tags, area });
    decks.push(pierDeck("w99", area, [4.2, 4.5, 4.7], 0, 0.3, tags));
  }
  const { facades } = await fitLane(features, decks);
  return facades[0];
}

test("a business with no street access can face a public walk, away from crossings and private paths", async () => {
  const found = await standAlongWalk();
  assert.ok(found.object?.facade, found.reason);
  assert.equal(tenants(found.object)[0].name, "Paper Lane");
  for (const tags of [
    { foot: "no" },
    { access: "private" },
    { access: "permit" },
    { footway: "sidewalk" },
    { footway: "crossing" },
    { indoor: "yes" },
    { level: "1" },
    { layer: "1" },
    { bridge: "yes" },
    { tunnel: "yes" },
    { highway: "steps" },
  ]) {
    assert.equal((await standAlongWalk({ tags })).object, undefined, JSON.stringify(tags));
  }
  const road = {
    source_key: "w12",
    tags: { highway: "residential" },
    line: [
      [-5, 16],
      [20, 16],
    ],
  };
  const { object } = await standAlongWalk({ other: [road] });
  assert.ok(object.position[2] < -11, "keep the street entry if it fits");
});

test("a supported business meets the surveyed deck with a path leading to the same deck", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const area = rectangle(-6, -9, 20, 22);
  const r = await standAlongWalk({ area });
  assert.ok(r.object, r.reason);
  assert.equal(r.object.position[1], 4.5);
  const [volume] = r.object.facade.volumes;
  assert.equal(volume.bottom, 0);
  assert.equal(volume.fronts.length, 1);
  assert.ok(volume.fronts[0].grade.every((h) => h === 0));
  assert.equal(tenants(r.object)[0].name, "Paper Lane");
  for (const tags of [{ bridge: "yes", layer: "1" }, { level: "1" }, { indoor: "yes" }, { foot: "private" }]) {
    assert.equal((await standAlongWalk({ area, tags })).object, undefined);
  }
});

test("low deck architecture depends on the support and mapped materials, independently of the shop", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const area = rectangle(-6, -9, 20, 22);
  for (const shop of ["books", "bakery", "grocery"]) {
    const { object } = await standAlongWalk({ area, building: { shop, "building:levels": "2" } });
    assert.equal(object.facade.style, "timber");
    assert.equal(object.facade.volumes[0].fronts[0].gallery, undefined);
  }
  for (const building of [
    { "building:architecture": "art_deco" },
    { "building:material": "brick" },
    { "building:levels": "7" },
  ]) {
    const r = await standAlongWalk({ area, building });
    assert.notEqual(r.object.facade.style, "timber");
  }
  assert.equal(fit({ "building:facade:material": "board_and_batten" }).facade.style, "timber");
});

test("an upper walk adds a gallery only along its overlap with the public wall", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const area = rectangle(-6, -9, 20, 22);
  const balcony = (
    tags = {},
    line = [
      [7, -1.2],
      [5, -1.2],
      [2, -1.2],
    ],
  ) => ({
    source_key: "w44",
    tags: { highway: "footway", level: "1", layer: "1", ...tags },
    line,
  });
  const project = async (way, levels = "2") =>
    (await standAlongWalk({ area, building: { "building:levels": levels }, other: [way] })).object.facade;
  const f = await project(balcony());
  const edge = f.volumes[0].fronts[0];
  assert.deepEqual(edge.gallery, [2, 7]);
  const tucked = [
    [7, 1.25],
    [2, 1.1],
  ];
  const covered = await project(balcony({}, tucked));
  assert.deepEqual(covered.volumes[0].fronts[0].gallery, [2, 7]);
  assert.deepEqual(covered.volumes[0].fronts[0].shops, edge.shops);
  assert.equal(edge.shops.length, 1);
  for (const way of [
    balcony({ indoor: "yes" }),
    balcony({ indoor: "yes" }, tucked),
    balcony({ tunnel: "building_passage" }, tucked),
    balcony({}, [
      [7, 2.6],
      [2, 2.6],
    ]),
    balcony({}, [
      [7, 2.2],
      [2, 0.1],
    ]),
    balcony({ access: "private" }),
    balcony({ bridge: "yes" }),
    balcony({ level: "2" }),
    balcony({ level: undefined }),
    balcony({}, [
      [4, -8],
      [4, 0],
    ]),
    balcony({}, [
      [0, -6],
      [9, -6],
    ]),
  ]) {
    assert.equal((await project(way)).volumes[0].fronts[0].gallery, undefined);
  }
  assert.equal((await project(balcony(), "1")).volumes[0].fronts[0].gallery, undefined);
  for (const invalid of [[7, 2], [-1, 5], [2, 10], [1, 1.1], [1, 6, 7], null]) {
    edge.gallery = invalid;
    assert.throws(() => checkFacade(f), /facade/);
  }
});

test("a path across water gives no entrance, a notch in a deck shortens the shopfront", async () => {
  const { rectangle } = await import("../pipeline/lib/geometry.mjs");
  const { difference } = await import("../pipeline/lib/booleans.mjs");
  const full = rectangle(-6, -9, 20, 22);
  for (const area of [rectangle(-6, -2, 20, 22), difference(full, rectangle(-4, -3, 15, -2))]) {
    assert.equal((await standAlongWalk({ area })).object, undefined);
  }
  const partial = difference(full, rectangle(6, -1.3, 16, -0.32));
  const r = await standAlongWalk({ area: partial });
  assert.ok(r.object, r.reason);
  const [front] = r.object.facade.volumes[0].fronts;
  const width = front.end - front.start;
  assert.ok(width >= 5.9 && width <= 6.001, "reserve an approach entirely on the deck: " + width);
});

test("a world and its refresh require complete stock and NFC lettering in both near libraries", async () => {
  const { facadeInventory } = await import("../pipeline/lib/facade-inventory.mjs");
  const { GltfWriter } = await import("../pipeline/lib/glb-writer.mjs");
  const { updateTile } = await import("../pipeline/lib/update-world.mjs");
  const { FACADE } = await import("../pipeline/lib/structure-models.mjs");
  const inventory = (omit, joined = "cluster-2453.2495-720") => {
    const kit = facadeInventory();
    for (let level = 0; level < 2; level++) {
      const glb = new GltfWriter({ meshopt: false });
      glb.json.materials = [
        "stock-books",
        "stock-shop1",
        "letterslab-65-650",
        "lettershared-233-470",
        "lettershared-24215-1000",
        joined,
      ].map((part) => ({ name: part + ":iron" + level })).filter(({ name }) => name !== omit);
      glb.json.meshes.push({ primitives: glb.json.materials.map((_, material) => ({ material })) });
      kit.read(level, "kit" + level + ".glb", glb.finish());
    }
    return kit;
  };
  // A component can hold one grapheme. It must never encode a whole word.
  for (const key of ["cluster-65.66-720", "cluster-2453.2495-0", "cluster-2453.55296-700"]) {
    assert.throws(() => inventory("", key), /invalid glyph/);
  }
  const original = "A" + "e\u0301" + " কি\u200e";
  const tenant = { stock: ["books", "shop1"], seed: 256, name: original, secondary: "店" };
  const facade = { key: "w234", volumes: [{ fronts: [{ shops: [], suites: [{ tenant }] }] }] };
  const tile = new GltfWriter({ meshopt: false });
  tile.json.asset.extras = { objects: [{ kind: FACADE.index, facade }] };
  const bytes = tile.finish();
  assert.doesNotThrow(() => inventory().check(facade));
  assert.equal(tenant.name, original);
  assert.throws(() => inventory("letterslab-65-650:iron0").check(facade), /w234.*kit0.glb.*U\+0041/);
  assert.throws(() => inventory("lettershared-233-470:iron0").check(facade), /w234.*kit0.glb.*U\+00E9/);
  assert.throws(() => inventory("lettershared-24215-1000:iron1").check(facade), /w234.*kit1.glb.*U\+5E97/);
  assert.throws(() => inventory("cluster-2453.2495-720:iron0").check(facade), /w234.*kit0.glb.*U\+0995 U\+09BF/);
  const broken = inventory("stock-shop1:iron1");
  assert.throws(() => broken.check(facade), /w234.*kit1.glb.*stock-shop1/);
  assert.throws(() => updateTile(bytes, { L: 18, x: 1, y: 1 }, () => {}, broken.check), /w234.*kit1.glb.*stock-shop1/);
});

test("a two-centimetre fold in the back wall cannot hide ten square millimetres of extra roof", () => {
  const outline = [
    [0, 0],
    [20, 0],
    [20, 20],
    [9.98, 20],
    [10, 20.001],
    [10.02, 20.001],
    [0, 20],
  ];
  const edges = ["street", "party", "back", "side", "back", "side", "party"].map((kind) => ({ kind, party: [] }));
  // The relative error is below one part per million. The player still
  // refuses the entire tile if the areas disagree by even half a mm².
  assert.throws(() => fit({}, [tenant], { ...lot, outline }, edges), /invalid runtime facade/u);
});

test("three corners on one line leave no roof triangle without area, and the check refuses one as the player does", () => {
  const outline = [
    [0, 0],
    [9, 0],
    [9, 12],
    [7.419, 11.547],
    [4.257, 10.641],
    [0, 12],
  ];
  const edges = ["street", "party", "back", "side", "back", "party"].map((kind) => ({ kind, party: [] }));
  const { facade } = fit({}, [tenant], { ...lot, outline }, edges);
  const [volume] = facade.volumes,
    points = volume.outline.map((p) => p.map((x) => Math.round(x * 1000)));
  const areas = Array.from({ length: volume.roof.length / 3 }, (_, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => points[volume.roof[3 * t + k]]);
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  });
  assert.ok(
    areas.every((area) => area > 0),
    `areas ${areas}`,
  );
  const flat = [
    [-243, 10641],
    [4500, 12000],
    [2919, 11547],
  ].map(([x, y]) => points.findIndex(([u, v]) => u === x && v === y));
  assert.ok(
    flat.every((k) => k >= 0),
    `corners ${JSON.stringify(points)}`,
  );
  assert.throws(
    () => checkFacade({ ...facade, volumes: [{ ...volume, roof: [...volume.roof, ...flat] }] }),
    /invalid runtime facade/u,
  );
});

test("a wall away from the street has windows from where its neighbours end, and none within the building", () => {
  const beside = (...tops) => ({ kind: "side", party: tops.map((up_to_m) => ({ from: 0, to: 12, up_to_m })) });
  const sides = (...walls) => fit({}, [tenant], lot, [faces[0], ...walls]).facade.volumes[0].sides;
  assert.deepEqual(sides(beside(4, 5.5), beside(), beside(9)), [{ edge: 1, foot: 5.5 }, { edge: 2, foot: 0 }]);
  assert.deepEqual(sides(beside(20), { kind: "party", party: [] }, beside(-2)), [{ edge: 3, foot: 0 }]);
});

test("a replacement facade library must preserve fixed parts and paint at each distance", async () => {
  const { facadeInventory } = await import("../pipeline/lib/facade-inventory.mjs");
  const { GltfWriter } = await import("../pipeline/lib/glb-writer.mjs");
  const kit = (level, names) => {
    const writer = new GltfWriter({ meshopt: false });
    writer.json.materials = names.map((part) => ({ name: part + level }));
    writer.json.meshes.push({ primitives: names.map((_, material) => ({ material })) });
    return writer.finish();
  };
  for (const level of [0, 1, 2, 3]) {
    const file = "front-" + level + ".glb";
    const fixed = ["roofL:slate", "plaster:cream", "trim-umber:wood"];
    const previous = kit(level, fixed);
    const replace = (names) => facadeInventory(() => previous).read(level, file, kit(level, names));
    assert.throws(
      () => replace(["roofL:slate", "oldPlaster:cream", "trim-umber:wood"]),
      (error) => error.message.includes(file) && error.message.includes("plaster"),
    );
    assert.throws(() => replace(fixed.slice(0, 2)), /trim-umber/);
    assert.doesNotThrow(() => replace([...fixed.toReversed(), "newPart:iron"]));
  }
  const previous = kit(0, ["letterslab-65-530:gold"]);
  const replace = (letter) => facadeInventory(() => previous).read(0, "front-0.glb", kit(0, [letter]));
  assert.throws(() => replace("letterslab-65-530:chalk"), /ink-gold/);
  assert.doesNotThrow(() => replace("letterslab-66-470:gold"));
});

test("the player pairs each facade primitive with its material in file order", async () => {
  const { facadeInventory } = await import("../pipeline/lib/facade-inventory.mjs");
  const { GltfWriter } = await import("../pipeline/lib/glb-writer.mjs");
  const read = (names, slots) => {
    const writer = new GltfWriter({ meshopt: false });
    writer.json.materials = names.map(name => ({ name }));
    writer.json.meshes.push({ primitives: slots.map(material => ({ material })) });
    facadeInventory().read(2, "distant.glb", writer.finish());
  };
  const pair = ["roof:slate2", "frame:wood2"];
  // A material with no geometry cannot supply a part.
  assert.throws(() => read(pair, [0]), /distant.glb.*material/);
  assert.throws(() => read(pair, [1, 0]), /distant.glb.*material/);
  assert.throws(() => read(pair, [0, 0]), /distant.glb.*material/);
  assert.throws(() => read([pair[0], pair[0]], [0, 1]), /distant.glb.*roof/);
  assert.throws(() => read(["roof:slate2:0"], [0]), /distant.glb.*roof/);
  assert.throws(() => read(["roof:slate1"], [0]), /distant.glb.*roof/);
  assert.throws(() => read([], []), /distant.glb.*material/);
  assert.doesNotThrow(() => read(pair, [0, 1]));
});

test("plain house uses the shared kit with a graded entrance and no invented tenant", () => {
  const result = fit({ building: "house" }, []);
  assert.ok(result);
  checkFacade(result.facade);
  assert.deepEqual(tenants(result), []);
  const [v] = result.facade.volumes;
  assert.deepEqual(v.fronts.map(f => f.edge), [0]);
  assert.equal(v.sides.some(s => s.edge === 1 || s.edge === 3), false);
  assert.deepEqual(result, fit({ building: "house" }, []));
  assert.equal(fit({ building: "garage" }, []), null);
});

test("upper bays require room beyond the wall, including at one end of a frontage", () => {
  const beside = (gap, top_m = 11, bottom_m = 0) => ({
    outline: [[7, -3], [12, -3], [12, -gap], [7, -gap]], top_m, bottom_m,
  });
  for (const style of ["victorian", "edwardian"]) {
    const place = (...neighbours) => fit({ "building:architecture": style }, [tenant], { ...lot, neighbours });
    const open = place();
    const narrow = place(beside(0.32));
    assert.equal(narrow.facade.style, "modern");
    assert.deepEqual(narrow.facade.volumes, open.facade.volumes);
    assert.deepEqual(place(beside(1.5)), open);
    assert.deepEqual(place(beside(0.3, 4)), open);
    assert.deepEqual(place(beside(0.3, 24, 14)), open);
    assert.equal(place(beside(0.8)).facade.style, style === "edwardian" ? style : "deco");
  }
});

test("full-width belts and crowns need clearance even outside the window columns", () => {
  const wall = (gap) => ({ outline: [[4, -2], [5, -2], [5, -gap], [4, -gap]], bottom_m: 0, top_m: 11 });
  for (const style of ["classical", "art_deco", "victorian", "edwardian"]) {
    const place = (gap) => fit({ "building:architecture": style }, [tenant], { ...lot, neighbours: [wall(gap)] });
    const open = place(1.5);
    const tight = place(0.29);
    assert.equal(tight.facade.style, "modern");
    assert.deepEqual(tight.facade.volumes, open.facade.volumes);
    assert.equal(place(0.46).facade.style, style === "classical" ? "classical" : "deco");
  }
});

test("a square trim end butting against a party wall is not a projecting corner", () => {
  const neighbour = { outline: [[9,-1],[14,-1],[14,9],[9,9]], bottom_m: 0, top_m: 16 };
  const plan = fit({ "building:architecture": "victorian" }, [tenant], { ...lot, neighbours: [neighbour] });
  assert.equal(plan.facade.style, "victorian");
});

test("a blocked return with another entrance gets no projecting window or belt", () => {
  const neighbour = { outline: [[2,-1],[8,-1],[8,-0.29],[2,-0.29]], bottom_m: 0, top_m: 16 };
  const edges = ["street","street","back","party"].map(kind => ({ kind, party: [] }));
  for (const style of ["modern", "edwardian", "deco"]) {
    const place = neighbours => fit({ building: "house", "building:architecture": style }, [], { ...lot, neighbours }, edges);
    const open = place([]).facade.volumes[0];
    assert.equal(open.fronts.length, 2);
    const fitted = place([neighbour]).facade.volumes[0];
    assert.equal(fitted.fronts.length, 1);
    assert.deepEqual(fitted.windows, [fitted.fronts[0].edge]);
    assert.equal(fitted.windows.length, open.windows.length - 1);
  }
});

test("a lone entrance uses the open part of a partly blocked street wall", () => {
  const neighbour = { outline: [[5,-1],[10,-1],[10,-0.28],[5,-0.28]], bottom_m: 0, top_m: 16 };
  const result = fit({ building: "house" }, [], { ...lot, neighbours: [neighbour] });
  checkFacade(result.facade);
  const v = result.facade.volumes[0];
  assert.equal(v.fronts.length, 1);
  assert(v.fronts[0].end <= 5);
  assert.equal(v.windows.length, 1);
});
