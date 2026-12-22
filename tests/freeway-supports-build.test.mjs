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
    mapped ? "a mapped pier appears in the pieces below the freeway" : "an unmapped span exports only girders",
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
