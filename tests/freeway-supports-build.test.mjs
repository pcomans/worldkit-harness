import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDir } from "./helpers.mjs";
import { PROJECTION, writeWorldPlace } from "./fixtures/world-place.mjs";
import { treeTiles } from "./reader.mjs";

for (const mapped of [false, true])
  test(
    mapped ? "a mapped pier appears in the pieces below the freeway" : "an unmapped span exports girders and outer parapets",
    () => {
      const dir = temporaryDir();
      const { place } = writeWorldPlace(dir, { decks: true, buildingRules: true });
      // The decks fixture deliberately puts a false hump over the street
      // underneath for the grading failure tests. Use its ordinary terrain.
      const ordinary = join(dir, "ordinary");
      writeWorldPlace(ordinary);
      copyFileSync(join(ordinary, "terrain.tif"), join(dir, "terrain.tif"));
      const map = join(dir, "place.osm");
      // Keep the host building and its nested part. The rest of the
      // building-rules fixture introduces unrelated road and height faults.
      writeFileSync(
        map,
        readFileSync(map, "utf8")
          .replace(/<way id="9[2-8]">[^]*?<\/way>/g, "")
          .replace(/(<way id="71">[^]*?k="highway" v=")residential/, "$1motorway_link"),
      );
      // A low footbridge over the south sidewalk alone at x=23, and the marked crossing beyond it.
      const low = [44, 55].map((y, i) => {
        const [lon, lat] = PROJECTION.toLonLat([23, y]);
        return `<node id="${9810 + i}" lat="${lat}" lon="${lon}"/>`;
      });
      const footbridge = '<way id="9810"><nd ref="9810"/><nd ref="9811"/><tag k="highway" v="footway"/><tag k="bridge" v="yes"/><tag k="layer" v="1"/></way>';
      // The two checks below cover both the obstruction and the open crossing.
      const crossingEnds = [52, 68].map((y, i) => {
        const [lon, lat] = PROJECTION.toLonLat([34, y]);
        return `<node id="${9800 + i}" lat="${lat}" lon="${lon}"/>`;
      });
      const crossing = '<way id="9800"><nd ref="9800"/><nd ref="9801"/><tag k="highway" v="footway"/><tag k="footway" v="crossing"/></way>';
      writeFileSync(map, readFileSync(map, "utf8")
        .replace("<way ", [...crossingEnds, ...low].join("\n") + "\n<way ")
        .replace('<tag k="name" v="Test Street"/>', '$&<tag k="sidewalk" v="both"/>')
        .replace("</osm>", crossing + footbridge + "\n</osm>"));
      if (!mapped) {
        // A low fence crosses below the deck at the future pier site.
        const ends = [114, 126].map((y, i) => {
          const [lon, lat] = PROJECTION.toLonLat([65, y]);
          return `<node id="${9900 + i}" lat="${lat}" lon="${lon}"/>`;
        });
        const fence = '<way id="9999"><nd ref="9900"/><nd ref="9901"/><tag k="barrier" v="fence"/></way>';
        writeFileSync(
          map,
          readFileSync(map, "utf8")
            .replace("<way ", ends.join("\n") + "\n<way ")
            .replace("</osm>", fence + "\n</osm>"),
        );
      }
      if (mapped) {
        const [lon, lat] = PROJECTION.toLonLat([65, 120]);
        const pier = `<node id="9999" lat="${lat}" lon="${lon}"><tag k="bridge:support" v="pier"/></node>`;
        writeFileSync(map, readFileSync(map, "utf8").replace("<way ", pier + "\n<way "));
      }
      const out = join(dir, "out");
      const result = spawnSync(process.execPath, ["pipeline/build-slice.mjs", place, out, "--grade"], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      });
      assert.equal(result.status, 0, (result.stdout + result.stderr).slice(-1600));
      const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
      const deck = todo.decks.decks.find((d) => d.key === "w71");
      assert.ok(deck.lists.supports?.some((r) => r.girders));
      assert.ok(deck.lists.supports.some(r => r.invented && r.parapets >= 2));
      assert.deepEqual(
        deck.lists.supports.flatMap((r) => r.sites.map((s) => s.source)),
        mapped ? ["n9999"] : [],
      );
      assert.match(deck.text, /provisional supports/);
      const tiles = treeTiles(out, { projection: PROJECTION });
      const orange = (t) => t.colour?.join() === "255,128,0";
      assert.ok(tiles.some((t) => t.decks.length));
      assert.ok(tiles.every((t) => t.decks.every((d) => !d.triangles.some(orange))));
      const faces = tiles.flatMap((t) => t.pieces.flatMap((d) => d.triangles)).filter(orange);
      assert.ok(faces.length);
      assert.ok(todo.inferred_road_edges?.some(r => r.source_key === "w1" && r.kind === "curb" && r.invented));
      // The fixture's residential street runs east at northing 60.
      for (const side of [-1, 1]) {
        assert.ok(faces.some(f => f.points.every(([x,,z]) =>
          x > 10 && x < 40 && side * (z + 60) > 2 && side * (z + 60) < 5)), "street curb on side " + side);
      }
      assert.ok(todo.inferred_road_edges.some(r => r.source_key === "w1" && r.sidewalk && r.lowered));
      // Compare the visible outer walk at the crossing to the same walk
      // beyond the flare. The fixture has a 2% longitudinal grade.
      for (const side of [-1, 1]) {
        const walk = faces.flatMap(f => f.points).filter(([x,,z]) =>
          x > 12 && x < 38 && side * (z + 60) > 6 && side * (z + 60) < 6.6);
        const abovePlane = x => Math.max(...walk.filter(([u]) => Math.abs(u - x) < 1)
          .map(([u,y,z]) => y - (20 + 0.02*u - 0.01*z)));
        if (side === 1) assert.ok(!walk.some(([x]) => Math.abs(x-23)<1), "south sidewalk clears the low deck");
        assert.ok(Math.abs(abovePlane(34) - 0.008) < 0.015, "lowered crossing at side " + side);
        assert.ok(Math.abs(abovePlane(18) - 0.15) < 0.015, "raised sidewalk at side " + side);
      }
      // The curb goes with the pavement under it, at T0 to T2. Orange crowns
      // stand above the freeway's deck on both sides at every level. The
      // pieces below it are the existing girders and any mapped support.
      for (let T = 0; T <= 4; T++) {
        const at = treeTiles(out, { projection: PROJECTION, T });
        const points = at.flatMap(t => t.pieces.flatMap(p => p.triangles)).filter(orange).flatMap(f => f.points);
        assert.equal(points.some(([x, , z]) => x > 10 && x < 40 && Math.abs(z + 60) < 7), T <= 2, `street curb at T${T}`);
        const road = at.flatMap(t => t.decks.flatMap(d => d.triangles.flatMap(t => t.points)))
          .filter(([x, , z]) => x > 40 && x < 110 && Math.abs(z + 120) < 10);
        for (const side of [-1, 1]) {
          const outer = Math.max(...road.map(([, , z]) => side * (z + 120)));
          const crown = points.filter(([, , z]) => Math.abs(side * (z + 120) - outer - 0.45) < 0.01);
          assert.ok(crown.some(([x, y]) => road.some(([u, v]) =>
            Math.abs(x - u) < 0.01 && Math.abs(y - v - 0.9) < 0.01)), `decoded parapet crown at T${T} on side ${side}`);
        }
      }
      if (!mapped) {
        const acrossFence = faces.some(
          ({ points }) => points.some(([x]) => x < 64.95) && points.some(([x]) => x > 65.05),
        );
        assert.ok(acrossFence, "girders continue over a low fence");
      }
      const tall = faces.filter(({ points }) => {
        const ys = points.map((p) => p[1]);
        return Math.max(...ys) - Math.min(...ys) > 1;
      });
      assert.equal(tall.length > 0, mapped);
      for (const { points } of tall) assert.ok(points.every(([x]) => Math.abs(x - 65) < 1));
    },
  );
