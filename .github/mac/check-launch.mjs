import { readFileSync } from "node:fs";

export function checkLaunch(log) {
  const error = log.match(/^\s*(?:SCRIPT )?ERROR:.*$/m);
  if (error) throw new Error(error[0]);
  const releases = log.match(/^HOSTED RELEASE [0-9a-f]{64}$/gm);
  if (releases?.length !== 1) throw new Error("Expected one hosted release from the exported game");
  const reports = log.split("\n").filter(line => line.startsWith("MEASURE "));
  if (reports.length !== 1) throw new Error("Expected one MEASURE report from the exported game");
  const report = JSON.parse(reports[0].slice(8));
  if (report.platform !== "macOS" || !(report.load_total_ms > 0) ||
      report.player?.enabled !== true || report.player.collides !== true) {
    throw new Error("Mac export did not finish loading with a playable start");
  }
}

if (import.meta.main) checkLaunch(readFileSync(process.argv[2], "utf8"));
