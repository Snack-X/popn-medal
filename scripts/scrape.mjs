// Fetch difficulty tables from the popn.wiki page API and write data/lv<NN>.json + data/levels.json.
// The API (see https://github.com/hyrorre/popn-wiki, server/api/page.get.ts) returns the raw
// wiki markdown, which is more stable than the rendered HTML.
// Usage: node scripts/scrape.mjs <level> [<level> ...]   e.g. node scripts/scrape.mjs 48

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const API_BASE = "https://popn.wiki/api/page?path=";
const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "data");

const levels = process.argv.slice(2).map(Number);
if (levels.length === 0 || levels.some((n) => !Number.isInteger(n))) {
  console.error("usage: node scripts/scrape.mjs <level> [<level> ...]");
  process.exit(1);
}

// "| \[pe\] |  | [トランスコア[**Ⓤ**]{color="orangered"}(EX)](/難易度表/...) | FLOWER[**Ⓤ**]{color="orangered"} | ... |"
// Escaped delimiters can appear inside link text (e.g. "[speedstar\[02\](EX)](/...)"), so they
// are hidden behind placeholder characters while the markup regexes run.
const ESCAPES = [
  ["[", "\u0001"],
  ["]", "\u0002"],
  ["{", "\u0003"],
  ["}", "\u0004"],
  ["*", "\u0005"],
];

function cellText(cell) {
  for (const [ch, placeholder] of ESCAPES) cell = cell.replaceAll("\\" + ch, placeholder);
  cell = cell.replace(/\*\*(.+?)\*\*/g, "$1"); // bold -> its text

  // MDC span [text]{attrs} -> its text.
  // Spans can nest in links and in other spans, so unwrap them first, from the inside out.
  const span = /\[([^\[\]]*)\]\{[^}]*\}/g;
  while (cell.search(span) !== -1) cell = cell.replace(span, "$1");

  cell = cell
    .replace(/\[([^\[\]]*)\]\([^)]*\)/g, "$1") // markdown link -> its text
    .replace(/\{[^}]*\}/g, "")                 // leftover MDC attrs, e.g. on links
    .replace(/<[^>]+>/g, "");                  // inline HTML (spans, nobr)
  for (const [ch, placeholder] of ESCAPES) cell = cell.replaceAll(placeholder, ch);
  return cell.replace(/\\(.)/g, "$1").trim(); // remaining markdown escapes
}

function parseTable(markdown) {
  const songs = [];
  let cols = null;
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) continue;
    if (/^\|[\s|:-]+$/.test(line)) continue; // separator row

    const cells = line
      .replace(/\\\|/g, "\u0000")
      .trim()
      .replace(/^\||\|$/g, "") // the closing pipe is optional, and some rows omit it
      .split("|")
      .map((c) => cellText(c.replaceAll("\u0000", "|")));

    if (cells.some((c) => c.includes("ジャンル名"))) {
      // header row: take column indices from it (table layout varies per page)
      cols = {
        genre: cells.findIndex((c) => c.includes("ジャンル名")),
        title: cells.indexOf("曲名"),
        diff: cells.indexOf("難易度"),
      };
      continue;
    }
    if (!cols || cells.length <= Math.max(cols.genre, cols.title, cols.diff)) continue;

    const genreRaw = cells[cols.genre];
    const title = cells[cols.title];
    const diffRaw = cells[cols.diff];

    // "トランスコアⓊ(EX)" -> genre "トランスコアⓊ", type "EX"
    const typeMatch = genreRaw.match(/[(（](EX|H|N)[)）]$/);
    const type = typeMatch ? typeMatch[1] : "";
    const genre = (typeMatch ? genreRaw.slice(0, typeMatch.index) : genreRaw).trim();

    // "強(+0.978±0.4)" -> diffType "強", diffValue "+0.978" (variance dropped)
    const diffMatch = diffRaw.match(/^([^(（]+)[(（]([+-]?\d+(?:\.\d+)?)/);

    songs.push({
      key: `${title}::${type}`,
      title,
      genre: genre || null,
      type,
      diffType: diffMatch ? diffMatch[1].trim() : null,
      diffValue: diffMatch ? diffMatch[2] : null,
    });
  }
  return songs;
}

await mkdir(DATA_DIR, { recursive: true });

let index = [];
try {
  index = JSON.parse(await readFile(path.join(DATA_DIR, "levels.json"), "utf8"));
} catch {
  // first run: no index yet
}

for (const level of levels) {
  const url = API_BASE + encodeURIComponent(`難易度表/lv${level}`);
  console.log(`fetching ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`lv${level}: HTTP ${res.status}`);
  const page = await res.json();

  const songs = parseTable(page.body);
  if (songs.length === 0) throw new Error(`lv${level}: no rows parsed`);

  const updated = new Date(page.updatedAt).toISOString().slice(0, 10);
  const out = { level, updated, songs };
  await writeFile(path.join(DATA_DIR, `lv${level}.json`), JSON.stringify(out, null, 1));
  console.log(`lv${level}: ${songs.length} songs (wiki updated ${updated})`);

  index = index.filter((e) => e.level !== level);
  index.push({ level, count: songs.length });
}

index.sort((a, b) => a.level - b.level);
await writeFile(path.join(DATA_DIR, "levels.json"), JSON.stringify(index, null, 1));
