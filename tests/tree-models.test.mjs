// A tree's model and size (pipeline/lib/tree-models.mjs chooseTreeModel,
// docs/TREE_MODELS.md, Sizes): the model nearest its trunk, drawn at the
// height its trunk gives on its variant's curve; without a trunk size its
// model's own size varied by its id, a guess; a scale past the range drawn
// at its end, a guess.

import assert from "node:assert/strict";
import test from "node:test";

import { GUESS_SPREAD, SCALE_RANGE, chooseTreeModel, sizeCurve } from "../pipeline/lib/tree-models.mjs";

// A made-up variant grown at three trunk sizes, height ∝ dbh^0.5.
const MODELS = [
  { dbh_cm: 10, height_m: 5 },
  { dbh_cm: 40, height_m: 10 },
  { dbh_cm: 90, height_m: 15 },
];

test("a variant's height curve is fitted to its models' sizes", () => {
  assert.ok(Math.abs(sizeCurve(MODELS) - 0.5) < 1e-9);
  assert.equal(sizeCurve([{ dbh_cm: 10, height_m: 5 }]), null);
  assert.equal(sizeCurve([{ dbh_cm: null, height_m: 7 }]), null);
});

test("a tree with a trunk size is drawn at the height its trunk gives", () => {
  // 50 cm: within ×1.35 of the 40 cm model only, so that one, at (50/40)^0.5.
  const big = chooseTreeModel(MODELS, 50, "n1");
  assert.equal(big.index, 1);
  assert.equal(big.scale, Math.round(Math.sqrt(50 / 40) * 1000) / 1000);
  assert.equal(big.size, "measured");
  assert.match(big.from, /trunk 50 cm: model 1 \(40 cm\)/u);
  // A model's own trunk: its own size.
  assert.equal(chooseTreeModel(MODELS, 90, "n2").scale, 1);
});

test("a trunk far past every model is drawn at the range's end, its size then a guess", () => {
  const huge = chooseTreeModel(MODELS, 500, "n3");
  assert.equal(huge.index, 2);
  assert.equal(huge.scale, SCALE_RANGE[1]);
  assert.equal(huge.size, "guess");
  assert.match(huge.from, /outside ×0\.6 to ×1\.6/u);
});

test("a tree without a trunk size: a model by its id, its own size varied by its id, a guess", () => {
  const scales = new Set();
  for (let i = 0; i < 200; i += 1) {
    const c = chooseTreeModel(MODELS, null, `n${i}`);
    assert.equal(c.size, "guess");
    assert.ok(c.scale >= 1 - GUESS_SPREAD && c.scale <= 1 + GUESS_SPREAD, `${c.scale}`);
    scales.add(c.scale);
    assert.deepEqual(chooseTreeModel(MODELS, null, `n${i}`), c, "the same id, the same choice");
  }
  assert.ok(scales.size > 50, "the sizes vary from tree to tree");
  // The stand-in without a size, without the others: varied too.
  const unknown = chooseTreeModel([{ dbh_cm: null, height_m: 7 }], 30, "n9");
  assert.equal(unknown.size, "guess");
  assert.ok(unknown.scale >= 1 - GUESS_SPREAD && unknown.scale <= 1 + GUESS_SPREAD);
});

test("a stand-in with a trunk size is drawn at the height that trunk gives on every species model, a guess", () => {
  const STAND_IN = [{ dbh_cm: null, height_m: 7 }];
  // On MODELS, 40 cm gives 10 m: the 7 m stand-in at ×10/7.
  const c = chooseTreeModel(STAND_IN, 40, "n10", [...MODELS, ...STAND_IN]);
  assert.equal(c.scale, Math.round((10 / 7) * 1000) / 1000);
  assert.equal(c.size, "guess");
  assert.match(c.from, /every species model together/u);
  // A tiny trunk: the range's end.
  assert.equal(chooseTreeModel(STAND_IN, 1, "n11", MODELS).scale, SCALE_RANGE[0]);
});
