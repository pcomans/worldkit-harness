// Small shared helpers: assertions, millimetre rounding and deterministic JSON.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const ROUNDING_M = 0.001;

export function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

// A file's SHA-256, hex.
export const fileSha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

// Rounds to the millimetre grid every emitted coordinate uses; never returns -0.
export function round3(value) {
  invariant(Number.isFinite(value), `Non-finite value ${value}`);
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value != null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, sortJson(value[key])]),
    );
  }
  return value;
}

// Two-space indent, keys in their given order, and every all-number array on
// one line (chunk files are mostly vertex/index arrays).
export function prettyJson(value) {
  const write = (node, indent) => {
    if (Array.isArray(node)) {
      if (node.length === 0) return "[]";
      if (node.every((item) => typeof item === "number")) return `[${node.join(",")}]`;
      const inner = `${indent}  `;
      return `[\n${node.map((item) => `${inner}${write(item, inner)}`).join(",\n")}\n${indent}]`;
    }
    if (node != null && typeof node === "object") {
      const keys = Object.keys(node);
      if (keys.length === 0) return "{}";
      const inner = `${indent}  `;
      return `{\n${keys.map((key) => `${inner}${JSON.stringify(key)}: ${write(node[key], inner)}`).join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(node);
  };
  return `${write(value, "")}\n`;
}

// prettyJson with sorted keys: the deterministic form every output uses.
export function stableJson(value) {
  return prettyJson(sortJson(value));
}

// OSM source keys: n/w/r prefix, then numeric id.
export function compareSourceKeys(left, right) {
  const order = { n: 0, w: 1, r: 2 };
  return (order[left[0]] - order[right[0]]) || (Number(left.slice(1)) - Number(right.slice(1)));
}
