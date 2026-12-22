import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const addon = new URL("../game/addons/meshopt_decoder/", import.meta.url);

test("the Linux decoder build requests both libraries Godot loads on x86-64", () => {
  const extension = readFileSync(new URL("meshopt_decoder.gdextension", addon), "utf8");
  const runs = execFileSync("bash", ["build.sh", "linux"], {
    cwd: addon, encoding: "utf8",
    env: { ...process.env, GODOT_CPP: "bindings", MESHOPT_BUILD_DIR: "objects", SCONS: "echo", JOBS: "1" },
  }).trim().split("\n");
  for (const kind of ["debug", "release"]) {
    const target = `template_${kind}`;
    const file = `libmeshopt_decoder.linux.${target}.x86_64.so`;
    assert.ok(runs.some((run) => [`target=${target}`, "platform=linux", "arch=x86_64"].every((arg) => run.split(" ").includes(arg))), target);
    assert.ok(extension.split("\n").includes(`linux.${kind}.x86_64 = "res://addons/meshopt_decoder/bin/${file}"`), file);
  }
});
