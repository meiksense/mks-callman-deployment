#!/usr/bin/env node
// Every relative link in the Markdown files points at a file that exists and,
// when it names an anchor (#section), at a heading that exists in that file.
// Anchors follow GitHub's rules: lower case, punctuation dropped, spaces to
// hyphens, a -1/-2 suffix for repeated headings.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const markdownFiles = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (name === ".git" || name === "node_modules") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return markdownFiles(path);
    return name.endsWith(".md") ? [path] : [];
  });

const withoutCode = (text) => text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");

const slug = (heading) =>
  heading
    .trim()
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");

const anchorCache = new Map();
const anchorsOf = (file) => {
  if (!anchorCache.has(file)) {
    const seen = new Map();
    const anchors = new Set();
    const text = readFileSync(file, "utf8").replace(/^```[\s\S]*?^```/gm, "");
    for (const match of text.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
      const base = slug(match[1].replace(/`/g, ""));
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      anchors.add(count === 0 ? base : `${base}-${count}`);
    }
    for (const match of text.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) anchors.add(match[1]);
    anchorCache.set(file, anchors);
  }
  return anchorCache.get(file);
};

const failures = [];
for (const file of markdownFiles(root)) {
  const text = withoutCode(readFileSync(file, "utf8"));
  for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (/^(https?:|mailto:|tel:)/.test(target)) continue;
    const [pathPart, anchor] = target.split("#");
    const targetFile = pathPart === "" ? file : resolve(dirname(file), decodeURI(pathPart));
    const where = relative(root, file);
    if (!existsSync(targetFile)) {
      failures.push(`${where}: ${target} — no such file`);
      continue;
    }
    if (anchor && targetFile.endsWith(".md") && !anchorsOf(targetFile).has(anchor)) {
      failures.push(`${where}: ${target} — no heading #${anchor} in ${relative(root, targetFile)}`);
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  process.exit(1);
}
console.log("ok   every relative link and anchor resolves");
