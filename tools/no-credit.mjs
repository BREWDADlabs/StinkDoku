#!/usr/bin/env node
// The game names nobody but its maker. This fails if the old credit to a school or its site comes back into any
// tracked file. The words are kept encoded so that no public file spells them, this one included.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENCODED = ['ZGl4aG9tZQ==', 'ZGl4IGhvbWVzY2hvb2w='];
// The public pages are held to more: neither word of the name may appear on its own.
const ENCODED_STRICT = ['ZGl4', 'aG9tZXNjaG9vbA=='];

const decode = (list) => list.map((w) => Buffer.from(w, 'base64').toString('utf8'));

/** The words of the old credit, lowercase. With `strict`, each word of the name on its own. */
export function creditWords({ strict = false } = {}) {
  return decode(strict ? ENCODED_STRICT : ENCODED);
}

/** True when the text contains the old credit, in any case. With `strict`, either word of the name on its own. */
export function findCredit(text, { strict = false } = {}) {
  const lower = text.toLowerCase();
  return creditWords({ strict }).some((w) => lower.includes(w));
}

/** Tracked text files that contain the old credit (the lockfile is generated and left out). */
export function scanRepo(cwd = process.cwd()) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' }).split('\0').filter(Boolean);
  return files.filter((f) => {
    if (f === 'package-lock.json') return false;
    let buf;
    try {
      buf = readFileSync(`${cwd}/${f}`);
    } catch {
      return false;
    }
    if (buf.includes(0)) return false; // binary
    return findCredit(buf.toString('utf8'));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hits = scanRepo();
  for (const f of hits) console.error(`third-party credit found in ${f}`);
  process.exit(hits.length ? 1 : 0);
}
