#!/usr/bin/env node
/**
 * Takes over what people answered in our test (people/): they see two real payments and say which one calls for help.
 *
 *   node scripts/people.mjs             the counts, which everybody can read, into people-answers.json
 *   TOKEN=... node scripts/people.mjs   also the words of those who said that we may publish them
 *
 * All answers count, and all words are kept as they came. `quotes` says which of the words the README shows.
 * `node scripts/render-evidence.mjs` puts them into the texts.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const SITE = "https://two-payments.pages.dev";
const file = new URL("../people-answers.json", import.meta.url);
const get = async (path, headers) => {
  const answer = await fetch(SITE + path, { headers });
  if (!answer.ok) throw new Error(`${path} answers ${answer.status}`);
  return answer.json();
};

const { TOKEN } = process.env;
const before = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { words: [], quotes: [0, 1] };
const { people, right, would } = await get("/api/tally");
const words = TOKEN
  ? Object.values((await get("/api/answers", { authorization: `Bearer ${TOKEN}` })).words).sort((a, b) => a.hour.localeCompare(b.hour)).map(({ words, name }) => ({ words, ...(name ? { name } : {}) }))
  : before.words;
writeFileSync(file, `${JSON.stringify({ test: SITE, count: `${SITE}/api/tally`, date: new Date().toISOString().slice(0, 10), people, right, would, words, quotes: before.quotes, doubt: before.doubt }, null, 2)}\n`);
console.log(`${people} people, ${right} right, ${words.length} with words that we may publish`);
