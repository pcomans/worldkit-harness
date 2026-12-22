import test from "node:test";
import assert from "node:assert/strict";
import { linkSync, mkdtempDisposableSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { complete, restore } from "../tools/scratch-archive.mjs";

test("completed scratch deduplicates per archive and verifies before restore", () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), "scratch-test-"));
  const path = (...names) => join(tmp.path, ...names);
  const env = {WK_SCRATCH:path("scratch"), WK_REFERENCE_ROOT:path("private"),
    WK_CACHE_REMOTE:path("cache"), WK_REFERENCE_REMOTE:path("evidence")};
  for (const dir of Object.values(env)) mkdirSync(dir);
  for (const job of ["a","b"]) {
    mkdirSync(path("scratch",job));
    writeFileSync(path("scratch",job,"result.bin"),"data");
    writeFileSync(path("scratch",job,".archive-files.json"),'["result.bin"]');
    writeFileSync(path("scratch",job,"credentials.json"),"private");
    complete("job",job,env);
  }
  const id = complete("job","a",env);
  const objects = path("cache","archives","job","objects");
  assert.equal(readdirSync(objects).length,1);
  restore("job",id,"new",env);
  assert.equal(readFileSync(path("scratch","new","result.bin"),"utf8"),"data");
  assert.throws(()=>restore("job",id,"a",env),/exists/);
  mkdirSync(path("private","shots"));
  writeFileSync(path("private","shots","ref.jpg"),"data");
  const ref = complete("reference","shots",env);
  restore("reference",ref,"copy",env);
  assert.equal(readFileSync(path("private","copy","ref.jpg"),"utf8"),"data");
  mkdirSync(path("cache","sub"));
  assert.throws(()=>complete("reference","shots",{...env,WK_REFERENCE_REMOTE:path("cache","sub")}),/separate/);
  writeFileSync(path("scratch","a","shot.png"),"image");
  const list = path("scratch","a",".archive-files.json");
  writeFileSync(list,'["shot.png"]');
  assert.throws(()=>complete("job","a",env),/shot.png/);
  linkSync(path("private","shots","ref.jpg"),path("scratch","a","linked.bin"));
  writeFileSync(list,'["linked.bin"]');
  assert.throws(()=>complete("job","a",env),/linked.bin/);
  symlinkSync(path("private"),path("scratch","link"));
  assert.throws(()=>complete("job","link",env),/link/);
  assert.throws(()=>complete("job","..",env));
  writeFileSync(join(objects,readdirSync(objects)[0]),"bad");
  assert.throws(()=>restore("job",id,"broken",env),/corrupt|Changed/);
  assert.ok(!readdirSync(path("scratch")).includes("broken"));
});
