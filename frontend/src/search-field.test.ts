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

function inputTags(source: string): string[] {
  const tags: string[] = [];
  const startRe = /<input\b/g;
  let match: RegExpExecArray | null;
  while ((match = startRe.exec(source))) {
    const start = match.index;
    let brace = 0;
    let quote: string | null = null;
    for (let i = start + "<input".length; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (ch === quote && source[i - 1] !== "\\") {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") {
        brace += 1;
        continue;
      }
      if (ch === "}") {
        brace = Math.max(0, brace - 1);
        continue;
      }
      if (ch === ">" && brace === 0) {
        tags.push(source.slice(start, i + 1));
        break;
      }
    }
  }
  return tags;
}

function searchLikeRawInputs(source: string): string[] {
  const found: string[] = [];
  for (const tag of inputTags(source)) {
    const placeholder = tag.match(SEARCH_PLACEHOLDER)?.[2] ?? "";
    if (SEARCH_LIKE.test(placeholder.trim())) {
      found.push(placeholder);
    }
  }
  return found;
}

test("scanner flags a raw search input when onChange comes first", () => {
  const sample =
    '<input onChange={(event) => setQ(event.target.value)} placeholder="Search Games…" />';
  expect(searchLikeRawInputs(sample)).toEqual(["Search Games…"]);
});

test("search-like placeholders render through SearchField", () => {
  const offenders: string[] = [];
  for (const file of tsxFiles(join(import.meta.dir))) {
    const source = readFileSync(file, "utf8");
    for (const placeholder of searchLikeRawInputs(source)) {
      offenders.push(`${file}: ${placeholder}`);
    }
  }
  expect(offenders).toEqual([]);
});
