import test from "node:test";
import assert from "node:assert/strict";
import { frameBudget, pixelRatio } from "./frame-budget.js";

test("a stalled GPU never builds a backlog or forces a catch-up burst", async () => {
  const done = Promise.withResolvers();
  const budget = frameBudget({ onSubmittedWorkDone: () => done.promise }, assert.fail);
  assert.ok(budget.due(0, true));
  budget.submitted(0);
  for (let t = 10; t < 1000; t += 10) assert.equal(budget.due(t, true), false);
  done.resolve();
  await done.promise;
  assert.ok(budget.due(1000, true));
  budget.submitted(1000);
  await done.promise;
  assert.equal(budget.due(1008, true), false);
  assert.ok(budget.due(1017, true));
});

test("idle redraws are sparse and input wakes the next frame", () => {
  const budget = frameBudget(null, assert.fail);
  budget.submitted(0);
  assert.equal(budget.due(100, false), false);
  assert.ok(budget.due(100, true));
  assert.ok(budget.due(200, false));
});

test("high DPI and large windows stay within a full HD drawing buffer", () => {
  for (const [w, h, dpr] of [
    [800, 500, 1],
    [1728, 1117, 2],
    [3840, 2160, 2],
  ]) {
    const ratio = pixelRatio(w, h, dpr);
    assert.ok(ratio <= dpr && Math.floor(w * ratio) * Math.floor(h * ratio) <= 1920 * 1080);
  }
});
