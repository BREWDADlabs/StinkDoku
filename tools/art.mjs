#!/usr/bin/env node
// The game's art (dragons, scenes, sounds, icons and splash screens) is not in this repository. It lives in a
// separate private repository and is copied into the working tree before a build. This tool does the copying and
// the checking; art.config.json names the repository, the commit to use and the paths the art fills.
//
//   node tools/art.mjs fetch   copy the art in (from STINKDOKU_ART_DIR if set, else a clone of the art repository)
//   node tools/art.mjs check   exit 1 with a clear message when the art is missing
//
// Environment:
//   STINKDOKU_ART_DIR   a local checkout of the art repository; used as it is, nothing is cloned
//   STINKDOKU_ART_REPO  a clone URL that replaces the one in art.config.json
//   STINKDOKU_ART_REF   a branch, tag or commit that replaces the one in art.config.json
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CACHE = join(ROOT, '.art');
/** One file that every complete copy of the art has; the build cannot work without it. */
const MARKER = 'app/static/art/manifest.json';

export const MISSING_ART_MESSAGE = [
  'The StinkDoku art is missing.',
  'The art is kept in a separate private repository and this code cannot be built or tested without it.',
  'If you have access, run `npm run art` (or set STINKDOKU_ART_DIR to a local checkout of the art repository).',
  'See "Art" in README.md.',
].join('\n');

export function readConfig(root = ROOT) {
  return JSON.parse(readFileSync(join(root, 'art.config.json'), 'utf8'));
}

/** True when the art has been copied into `root`. */
export function hasArt(root = ROOT) {
  return existsSync(join(root, MARKER));
}

/** Every file under `dir`, as paths relative to it. */
function listFiles(dir, base = '') {
  return readdirSync(join(dir, base), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(dir, join(base, entry.name)) : [join(base, entry.name)]);
}

/**
 * Copies the art from `source` into `root`. Only files under the paths listed in art.config.json are copied, so a
 * file added to the art repository by mistake can never overwrite code. Returns the number of files copied.
 */
export function copyArt(source, root = ROOT, config = readConfig(root)) {
  let copied = 0;
  for (const path of config.paths) {
    const from = join(source, path);
    if (!existsSync(from)) throw new Error(`The art source ${source} has no ${path}. Is it the right repository and commit?`);
    const files = statSync(from).isDirectory() ? listFiles(from).map((file) => join(path, file)) : [path];
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      cpSync(join(source, file), join(root, file));
      copied += 1;
    }
  }
  return copied;
}

function git(args, cwd) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
}

/** Clones (or updates) the art repository into .art/ and returns that folder. */
function cloneArt(config) {
  const repo = process.env.STINKDOKU_ART_REPO || config.repo;
  const ref = process.env.STINKDOKU_ART_REF || config.ref;
  try {
    if (!existsSync(join(CACHE, '.git'))) {
      rmSync(CACHE, { recursive: true, force: true });
      git(['init', '--quiet', CACHE], ROOT);
      git(['remote', 'add', 'origin', repo], CACHE);
    } else {
      git(['remote', 'set-url', 'origin', repo], CACHE);
    }
    git(['fetch', '--quiet', '--depth', '1', 'origin', ref], CACHE);
    git(['checkout', '--quiet', '--force', 'FETCH_HEAD'], CACHE);
  } catch {
    throw new Error(`Could not get the art from ${repo} (${ref}).\n${MISSING_ART_MESSAGE}`);
  }
  return CACHE;
}

function main(command) {
  if (command === 'check') {
    if (hasArt()) return;
    console.error(MISSING_ART_MESSAGE);
    process.exit(1);
  }
  if (command === 'fetch') {
    const config = readConfig();
    const local = process.env.STINKDOKU_ART_DIR;
    if (local && !existsSync(local)) throw new Error(`STINKDOKU_ART_DIR is ${local}, which does not exist.`);
    const source = local || cloneArt(config);
    console.log(`art: copied ${copyArt(source, ROOT, config)} files from ${source}`);
    return;
  }
  console.error('usage: node tools/art.mjs fetch|check');
  process.exit(2);
}

// Run as a command (not imported by a test). The real paths are compared because a temporary folder can be a symlink.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try {
    main(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
