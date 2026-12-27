// The SHA-256 of each file named on stdin (a JSON array of paths), as a JSON
// array in the same order. shared-cache.mjs runs this as a process of its own:
// a place's data are 100 000 files, and a cloud machine's new drive answers one
// reader at a time so slowly that a build waited 20 minutes for them. Asked for
// many at once it takes about a minute.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { json } from "node:stream/consumers";

const paths = await json(process.stdin);
const digests = new Array(paths.length);
let next = 0;
await Promise.all(Array.from({ length: 64 }, async () => {
  while (next < paths.length) {
    const at = next++, hash = createHash("sha256");
    for await (const block of createReadStream(paths[at], { highWaterMark: 1 << 20 })) hash.update(block);
    digests[at] = hash.digest("hex");
  }
}));
process.stdout.write(JSON.stringify(digests));
