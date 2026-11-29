// Vite plugin: after the build it writes /sw.js (compiled from app/src/sw/worker.ts with the precache list and
// a version), /reload-guard.js (the classic external script that reloads once if the page never booted) and
// precache.json (the list, for the size budget). It also adds the guard script to the page.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { buildPrecache, versionOf } from './sw-precache.mjs';

// If a new service worker takes over while the game has not started (the page and its cached scripts came from
// different versions, so the module failed to load), load the page again once. A running game is never reloaded.
export const RELOAD_GUARD = `if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('controllerchange',function(){if(window.__sdBooted)return;try{if(sessionStorage.getItem('sd-reload'))return;sessionStorage.setItem('sd-reload','1')}catch(e){}location.reload()});\n`;

/** The short git SHA of the commit being built, so a stale bundle in a native app is visible on the version line. */
export function gitSha() {
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev';
    // A build made with uncommitted changes to tracked files says so, so a tester can tell it from the committed commit.
    const dirty = execSync('git status --porcelain --untracked-files=no', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() !== '';
    return dirty && sha !== 'dev' ? `${sha}-dirty` : sha;
  } catch {
    return 'dev';
  }
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function swPlugin() {
  let outDir = '';
  return {
    name: 'stinky-sw',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: './reload-guard.js' }, injectTo: 'head-prepend' }],
    async closeBundle() {
      writeFileSync(join(outDir, 'reload-guard.js'), RELOAD_GUARD);
      writeFileSync(join(outDir, 'version.json'), JSON.stringify({ sha: gitSha() }) + '\n'); // not precached: it must always be fresh
      const files = walk(outDir).map((p) => p.slice(outDir.length + 1).split('\\').join('/'));
      const precache = buildPrecache(files);
      // Art that is not precached is still kept by the worker the first time it is shown. Its bytes are part of the version
      // too, so a deploy that only changes a picture or an animation sheet (same file name) reaches players.
      const art = createHash('sha256');
      for (const f of files.filter((f) => f.startsWith('art/') && !precache.includes('./' + f)).sort()) art.update(f).update(readFileSync(join(outDir, f)));
      const version = createHash('sha256').update(versionOf(precache, (rel) => readFileSync(join(outDir, rel)))).update(art.digest('hex')).digest('hex').slice(0, 12);
      const out = await build({
        entryPoints: [resolve('app/src/sw/worker.ts')],
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'es2020',
        write: false,
        define: { __PRECACHE__: JSON.stringify(precache), __VERSION__: JSON.stringify(version) },
      });
      writeFileSync(join(outDir, 'sw.js'), out.outputFiles[0].text);
      writeFileSync(join(outDir, 'precache.json'), JSON.stringify({ version, precache }, null, 1));
    },
  };
}
