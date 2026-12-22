// Shared by the translated Cesium tests (tests/cesium-*.test.mjs, PHP-241):
// how a translated test is registered, how a disabled one is reported, and
// how a known red runs.
//
// Translated from CesiumJS (https://github.com/CesiumGS/cesium, tag 1.148,
// Copyright 2011-2026 CesiumJS Contributors) and cesium-native
// (https://github.com/CesiumGS/cesium-native, tag v0.67.0, Copyright Cesium
// GS, Inc. and Contributors), both under the Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0; its text: tests/cesium/LICENSE).
// Each test names the Cesium test it translates (file:line at those tags);
// the changes are ours: our API, our conventions (y from the south, two
// level-0 roots), made-up coordinates instead of real places. Helpers for
// a test's failure text (show, same, mustRead, mustRefuse): a known red's
// declared failure says what ours did.

import assert from "node:assert/strict";
import test from "node:test";

import { KNOWN_RED, SKIPPED } from "../declared.mjs";

/**
 * A translated test: `id` names it in tests/declared.mjs when it is a skip
 * or a known red; `from` is the Cesium test it translates. Its name is
 * "<id> (<from>)". The declarations are node's own (tests/declared.mjs):
 *
 * - Skipped (SKIPPED has the id: a thing we never intend to build):
 *   test(name, { skip: "NOT RUN: <reason>" }): never run, never a pass.
 * - Known red (KNOWN_RED has the id): test(name, { todo: "KNOWN RED
 *   <ticket>" }), which node still runs and does not count as a failure.
 * - Otherwise an ordinary test.
 */
export function cesiumTest(id, from, fn) {
  const off = SKIPPED.find((d) => d.id === id);
  const red = KNOWN_RED.find((r) => r.id === id);
  test(`${id} (${from})`, off ? { skip: `NOT RUN: ${off.reason}` } : red ? { todo: knownRed(id) } : {}, fn);
}

/**
 * The todo of a test declared a known red in tests/declared.mjs, "KNOWN RED
 * <ticket>", for a contract test (a plain test(...), citing no Cesium
 * test). Refuses an id the list does not declare.
 */
export function knownRed(id) {
  const red = KNOWN_RED.find((r) => r.id === id);
  if (!red) throw new Error(`${id}: not declared a known red in tests/declared.mjs`);
  return `KNOWN RED ${red.ticket}`;
}

/** |a - b| <= eps, with a message naming what. */
export function near(a, b, eps, what) {
  if (!(Math.abs(a - b) <= eps)) throw new Error(`${what}: ${a} is not within ${eps} of ${b} (off by ${Math.abs(a - b)})`);
}

/** Each component of a and b within eps. */
export function nearAll(a, b, eps, what) {
  if (a.length !== b.length) throw new Error(`${what}: ${a.length} values for ${b.length}`);
  for (let i = 0; i < a.length; i += 1) near(a[i], b[i], eps, `${what}[${i}]`);
}

/** CesiumMath.EPSILONn. */
export const EPS = (n) => 10 ** -n;

/** A value as short text for a failure message (typed arrays as lists, bigints with n, at most 160 characters). */
export function show(v) {
  if (v === undefined) return "undefined";
  const s = JSON.stringify(v, (k, x) => (typeof x === "bigint" ? `${x}n` : ArrayBuffer.isView(x) ? Array.from(x) : x)) ?? String(v);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
}

/** got deep-equal to want (strictly), else an Error "<what>: <got>, not <want>". */
export function same(got, want, what) {
  let differs = false;
  try {
    assert.deepStrictEqual(got, want);
  } catch {
    differs = true;
  }
  if (differs) throw new Error(`${what}: ${show(got)}, not ${show(want)}`);
}

const crash = (e) => e instanceof TypeError || e instanceof RangeError;

/** fn()'s value, where Cesium reads the input; else an Error "<what>: refused (<message>), not read" or "<what>: crashed (<name>: <message>), not read". */
export function mustRead(fn, what) {
  try {
    return fn();
  } catch (e) {
    throw new Error(`${what}: ${crash(e) ? `crashed (${e.name}: ${e.message})` : `refused (${e.message})`}, not read`);
  }
}

/**
 * fn() must refuse by name: throw an Error that is no crash (TypeError,
 * RangeError) and whose message matches `named`. Else an Error "<what>:
 * read, not refused" (an object came back), "answered <value>, not
 * refused", "crashed (<name>: <message>), naming nothing" or "refused
 * naming something else (<message>)".
 */
export function mustRefuse(fn, named, what) {
  let value;
  try {
    value = fn();
  } catch (e) {
    if (crash(e)) throw new Error(`${what}: crashed (${e.name}: ${e.message}), naming nothing`);
    if (!named.test(e.message)) throw new Error(`${what}: refused naming something else (${e.message})`);
    return e;
  }
  throw new Error(`${what}: ${value !== null && typeof value === "object" ? "read" : `answered ${show(value)}`}, not refused`);
}
