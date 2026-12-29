// Check the actual shared geometry while the catalogue is read. There are
// no per-shop downloads to repair a missing insert or a missing alphabet.
import { parseGlb } from "./glb-read.mjs";

function components(level, file, bytes) {
  let json;
  try {
    ({ json } = parseGlb(bytes));
  } catch (error) {
    throw Error(file + ": " + error.message, { cause: error });
  }
  if (json.meshes?.length !== 1) throw Error(file + ": expected a single facade mesh");
  // The player looks up MaterialN for primitive N. A spare, missing or
  // reordered slot can give even an unrelated window the wrong geometry.
  const { primitives } = json.meshes[0];
  if (!primitives?.length || primitives.length !== json.materials?.length)
    throw Error(file + ": expected a material per facade primitive");
  const labels = new Set(), parts = new Set(), letters = new Set();
  for (const [index, { material }] of primitives.entries()) {
    if (index !== material) throw Error(file + ": expected material " + index + ", got " + material);
    const label = json.materials[index]?.name;
    const [key, role, extra] = typeof label === "string" ? label.split(":") : [];
    if (!key || !role?.slice(0, -1) || !role.endsWith(String(level)) || extra != null || labels.has(label))
      throw Error(file + ": invalid or duplicate facade component " + label);
    labels.add(label);
    if (!key.startsWith("letter")) {
      parts.add(key);
      continue;
    }
    const glyph = /^letter(sans|slab|narrow|shared)-(\d+)-(\d+)$/u.exec(key);
    if (!glyph || +glyph[2] > 0x10ffff || +glyph[3] <= 0) throw Error(file + ": invalid glyph " + key);
    parts.add("ink-" + role.slice(0, -1));
    letters.add(glyph[1] + "/" + glyph[2]);
  }
  return { file, parts, letters };
}

export function facadeInventory(previous) {
  const levels = [];
  function read(level, file, bytes) {
    const current = components(level, file, bytes);
    // Layout, room and paint choices happen at runtime, including for
    // parts never named in a tile. Check the actual names for glyphs below.
    if (previous) {
      const old = components(level, file, previous(file));
      for (const key of old.parts) if (!current.parts.has(key)) throw Error(file + ": replacement lacks " + key);
    }
    levels[level] = current;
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
