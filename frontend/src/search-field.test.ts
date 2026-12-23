import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SEARCH_PLACEHOLDER = /placeholder\s*=\s*(?:\{\s*)?(["'`])([^"'`]*)\1/;
const SEARCH_LIKE = /^(search|find|filter)\b/i;

function tsxFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "gen") {
        continue;
      }
      files.push(...tsxFiles(path));
      continue;
    }
    if (entry.name.endsWith(".tsx")) {
      files.push(path);
    }
  }
  return files;
}

test("search-like placeholders render through SearchField", () => {
  const offenders: string[] = [];
  for (const file of tsxFiles(join(import.meta.dir))) {
    if (file.endsWith("/ui.tsx")) {
      continue;
    }
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/<input\b[\s\S]*?(?:\/>|>)/g)) {
      const placeholder = match[0].match(SEARCH_PLACEHOLDER)?.[2] ?? "";
      if (SEARCH_LIKE.test(placeholder.trim())) {
        offenders.push(`${file}: ${placeholder}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});
