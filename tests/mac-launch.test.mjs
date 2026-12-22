import assert from "node:assert/strict";
import test from "node:test";
import { checkLaunch } from "../.github/mac/check-launch.mjs";

const ready = 'MEASURE {"platform":"macOS","player":{"enabled":true,"collides":true},"load_total_ms":42}';

test("Mac release needs one completed load with an active player and no engine errors", () => {
  const header = "HOSTED RELEASE " + "a".repeat(64) + "\n";
  checkLaunch(header + ready);
  for (const log of ["", ready + "\n" + ready, "MEASURE {}", ready.replace("true", "false"),
    "ERROR: missing texture\n" + ready, ready + "\nSCRIPT ERROR: invalid call"]) {
    assert.throws(() => checkLaunch(header + log));
  }
});

test("Mac export must resolve one hosted release", () => {
  assert.throws(() => checkLaunch(ready));
  assert.throws(() => checkLaunch("HOSTED RELEASE invalid\n" + ready));
});
