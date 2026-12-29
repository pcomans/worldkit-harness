// A single shared Blender piece can carry several Unicode scalars. Segment
// before collecting the alphabet and when checking either sign level. The
// original spelling (including spaces and direction marks) stays in the tile.
const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
export function* signLetters(text) {
  for (const { segment } of graphemes.segment(text.normalize("NFC"))) {
    if (!/^[\p{White_Space}\p{Bidi_Control}]+$/u.test(segment)) yield segment;
  }
}
