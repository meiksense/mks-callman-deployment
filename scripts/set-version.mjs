#!/usr/bin/env node
// Moves this repository to the on-prem version being prepared:
// release-manifest.json, helm/callman/Chart.yaml and every "this guide
// describes" header that scripts/check-versions.mjs checks.
//
//   node scripts/set-version.mjs <onprem> [--cli x.y.z] [--mcp x.y.z]
//
// The chart and the desktop app carry the on-prem version. The CLI and MCP
// versions change only when given. Run check-versions.mjs afterwards (CI does).
import { readFileSync, writeFileSync } from "node:fs";

const SEMVER = /^\d+\.\d+\.\d+$/;
const args = process.argv.slice(2);
const usage = () => {
  console.error("usage: node scripts/set-version.mjs <onprem x.y.z> [--cli x.y.z] [--mcp x.y.z]");
  process.exit(2);
};
const onprem = args.shift();
if (!onprem || !SEMVER.test(onprem)) usage();
const extra = {};
while (args.length > 0) {
  const flag = args.shift();
  const value = args.shift();
  if (!["--cli", "--mcp"].includes(flag) || !value || !SEMVER.test(value)) usage();
  extra[flag.slice(2)] = value;
}

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const write = (file, text) => writeFileSync(new URL(file, root), text);

const manifest = JSON.parse(read("release-manifest.json"));
const old = { ...manifest };
const next = { ...manifest, onprem, chart: onprem, desktop: onprem, ...extra };
write("release-manifest.json", `${JSON.stringify(next, null, 2)}\n`);

const chartFile = "helm/callman/Chart.yaml";
write(
  chartFile,
  read(chartFile)
    .replace(/^version:.*$/m, `version: ${next.chart}`)
    .replace(/^appVersion:.*$/m, `appVersion: "${next.onprem}"`),
);

// Only inside the headers check-versions.mjs reads, so history and examples
// elsewhere in a doc stay as they are.
const HEADERS = [
  ["README.md", /This documentation describes[\s\S]*?\n\n/],
  ["docs/INSTALL.md", /This guide describes[\s\S]*?\n\n/],
  ["docs/HELM-INSTALL.md", /This guide describes[\s\S]*?\n\n/],
  ["docs/POC-EVALUATION-GUIDE.md", /Versions this guide describes[\s\S]*?\n\n/],
  ["docs/THIRD-PARTY.md", /It describes desktop[^\n]*\n/],
];
const CLAIMS = [
  [/(Callman on-prem\s+)\d+\.\d+\.\d+/g, next.onprem],
  [/(Helm chart\s+)\d+\.\d+\.\d+/g, next.chart],
  [/(desktop\s+\*{0,2})\d+\.\d+\.\d+/g, next.desktop],
  [/(`callme-cli`\)?\s+)\d+\.\d+\.\d+/g, next.cli],
  [/(`callman-mcp`\)?\s+)\d+\.\d+\.\d+/g, next.mcp],
];
// The component line ("backend, admin panel and UI-test runner 1.1.0") moves
// with the on-prem version.
const COMPONENTS = new RegExp(`((?:runner|panel|backend)\\s+)${old.onprem.replace(/\./g, "\\.")}\\b`, "g");

for (const [file, pattern] of HEADERS) {
  const text = read(file);
  const header = text.match(pattern)?.[0];
  if (!header) {
    console.error(`FAIL ${file}: the versions header was not found`);
    process.exit(1);
  }
  let updated = header;
  for (const [claim, version] of CLAIMS) updated = updated.replace(claim, `$1${version}`);
  updated = updated.replace(COMPONENTS, `$1${next.onprem}`);
  write(file, text.replace(header, updated));
}

console.log(`set ${JSON.stringify(next)}`);
console.log("now: node scripts/check-versions.mjs, and update the install examples (git checkout v…) if you want them to name the new version");
