#!/usr/bin/env node
/**
 * Hashem API Parity Test
 * Fails if any route in src/lib/hashem/manifest.json is neither mapped in
 * src/lib/hashem/routeMap.ts nor explicitly listed in src/lib/hashem/excluded.json
 * with a non-empty reason.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(root, "src/lib/hashem/manifest.json"), "utf8"));
const excluded = JSON.parse(fs.readFileSync(path.join(root, "src/lib/hashem/excluded.json"), "utf8"));
const routeMapSrc = fs.readFileSync(path.join(root, "src/lib/hashem/routeMap.ts"), "utf8");

const missing = [];
const badExcluded = [];
let mappedCount = 0;
let excludedCount = 0;

for (const r of manifest.routes) {
  const key = `${r.method} ${r.path}`;
  if (Object.prototype.hasOwnProperty.call(excluded, key)) {
    const entry = excluded[key];
    if (!entry || typeof entry.reason !== "string" || entry.reason.trim().length < 5) {
      badExcluded.push(key);
    } else {
      excludedCount++;
    }
    continue;
  }
  if (routeMapSrc.includes(`"${key}"`)) {
    mappedCount++;
    continue;
  }
  missing.push(`${key} (${r.handler})`);
}

if (badExcluded.length > 0) {
  console.error("Excluded routes missing reason:", badExcluded);
  process.exit(1);
}
if (missing.length > 0) {
  console.error(`PARITY FAILURE: ${missing.length} Hashem routes are neither mapped nor excluded:`);
  for (const m of missing) console.error("  -", m);
  process.exit(1);
}

console.log(
  `HASHEM PARITY OK: ${manifest.routes.length} routes (${mappedCount} mapped to Jafar screens, ${excludedCount} explicitly excluded with reasons).`
);
