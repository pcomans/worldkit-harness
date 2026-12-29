// Check the actual shared geometry while the catalogue is read. There are
// no per-shop downloads to repair a missing insert or a missing alphabet.
import { parseGlb } from "./glb-read.mjs";

export function facadeInventory() {
  const levels = [];
  function read(level, file, bytes) {
    // Only the first two levels have signs and window displays.
    if (level > 1) return;
    let json;
    try {
      ({ json } = parseGlb(bytes));
    } catch (error) {
      throw Error(file + ": " + error.message, { cause: error });
    }
    const parts = new Set(),
      letters = new Set();
    if (json.meshes?.length !== 1) throw Error(file + ": expected a single facade mesh");
    for (const { material } of json.meshes[0].primitives) {
      const label = json.materials?.[material]?.name;
      const [key, role] = label?.split(":") ?? [];
      if (!key || !role?.endsWith(String(level))) throw Error(file + ": invalid facade component " + label);
      if (!key.startsWith("letter")) {
        parts.add(key);
        continue;
      }
      const glyph = /^letter(sans|slab|narrow|shared)-(\d+)-(\d+)$/u.exec(key);
      if (!glyph || +glyph[2] > 0x10ffff || +glyph[3] <= 0) throw Error(file + ": invalid glyph " + key);
      letters.add(glyph[1] + "/" + glyph[2]);
    }
    levels[level] = { file, parts, letters };
  }

  function check({ key, volumes }) {
    for (const volume of volumes)
      for (const front of volume.fronts) {
        for (const { tenant } of [...front.shops, ...front.suites]) {
          // Mirrors sign_face and lettering in the player. A supplementary
          // glyph works in every face. Keep the original mapped spelling.
          const face = ["sans", "slab", "narrow"][(tenant.seed >> 8) % 3];
          for (let level = 0; level < 2; level++) {
            if (!levels[level]) throw Error(key + ": no facade library at level " + level);
            const { file, parts, letters } = levels[level];
            for (const id of tenant.stock) {
              if (!parts.has("stock-" + id)) throw Error(key + ": " + file + " lacks stock-" + id);
            }
            for (const text of [tenant.name, tenant.secondary ?? ""])
              for (const c of text.normalize("NFC")) {
                if (/\p{White_Space}/u.test(c)) continue;
                const code = c.codePointAt(0);
                if (!letters.has(face + "/" + code) && !letters.has("shared/" + code)) {
                  const scalar = "U+" + code.toString(16).toUpperCase().padStart(4, "0");
                  throw Error(
                    key +
                      ": " +
                      file +
                      " lacks " +
                      scalar +
                      " in " +
                      face +
                      " or shared lettering. Rebuild the sign character set from the map.",
                  );
                }
              }
          }
        }
      }
  }
  return { read, check };
}
