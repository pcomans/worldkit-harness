// Both the building and its tile use RGB bytes, a finite range in metres,
// and unitless Godot energy. Only the coordinate frame changes on the way.
export function checkLights(lights, where, authored = false) {
  if (!Array.isArray(lights) || !lights.length) throw Error(where + ": expected nonempty lights array");
  const keys = ["at", "rgb", "energy", "range_m", "cone_deg"];
  if (authored) keys.push("ev", "ev_by");
  for (const [i, light] of lights.entries()) {
    const fail = (why) => { throw Error(where + "[" + i + "]: " + why); };
    if (!light || typeof light !== "object" || Array.isArray(light)) fail("expected a light");
    for (const key of Object.keys(light)) if (!keys.includes(key)) fail("unknown field " + key);
    const triple = (v, check) => Array.isArray(v) && v.length === 3 && v.every(check);
    if (!triple(light.at, Number.isFinite)) fail("at must contain three finite coordinates");
    if (!triple(light.rgb, (v) => Number.isInteger(v) && v >= 0 && v <= 255)) fail("rgb must contain three bytes");
    for (const key of ["energy", "range_m"]) {
      if (!Number.isFinite(light[key]) || light[key] <= 0) fail(key + " must be finite and positive");
    }
    if ("cone_deg" in light && !(Number.isFinite(light.cone_deg) && light.cone_deg > 0 && light.cone_deg < 90))
      fail("cone_deg must be between 0 and 90 exclusive");
  }
}
