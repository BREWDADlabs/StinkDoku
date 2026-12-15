// The nine dragons are numbered 01 to 09, and the eighth is the pocket dragon (`dragon-08-mint-gold`). Earlier versions
// shipped a serpent as art slot 08 (`dragon-08-mint-pink`) and the pocket dragon as art slot 10
// (`dragon-10-periwinkle-gold`), and players can still have those files cached. Nothing under either old name may
// ship: no file, no entry in the art data, no precache entry.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildPrecache, versionOf } from '../../../tools/sw-precache.mjs';
import { CACHE_PREFIX, createHandlers, type WorkerEnv } from './worker';

const root = process.cwd();
/** Names that must not ship: the serpent's, and the pocket dragon's old ones. */
const OLD = /mint-pink|dragon-10|periwinkle-gold/i;
const TEXT = /\.(json|md|html|css|js|svg|txt|webmanifest)$|SHA256SUMS$|_headers$/;

function walk(dir: string, base = ''): string[] {
  return readdirSync(resolve(root, dir, base), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, join(base, e.name)) : [join(base, e.name)]));
}
const naming = (dir: string, files: string[]): string[] => files.filter((f) => OLD.test(f) || (TEXT.test(f) && OLD.test(readFileSync(resolve(root, dir, f), 'utf8'))));

describe('the shipped dragon files are 01 to 09', () => {
  const files = walk('app/static');

  it('no file under app/static is the serpent\'s or carries the old number 10, by name or inside (stills, sheets, win frame layers, anim.json, manifest, README, SHA256SUMS)', () => {
    expect(files.length).toBeGreaterThan(290);
    expect(naming('app/static', files)).toEqual([]);
    expect(files.filter((f) => /^art\/dragons\/dragon-\d\d-[a-z-]+\.webp$/.test(f)).map((f) => f.slice(19, 21))).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(files.filter((f) => /^art\/ui\/win-dragon-\d\d-(behind|tips)\.webp$/.test(f)).map((f) => f.slice(18, 20))).toEqual(['01', '01', '02', '02', '03', '03', '04', '04', '05', '05', '06', '06', '07', '07', '08', '08', '09', '09']);
    // every file numbered 08 is the gold pocket dragon's
    expect(files.filter((f) => /dragon-08/.test(f) && !/win-dragon-08-(behind|tips)\.webp$/.test(f)).every((f) => f.includes('dragon-08-mint-gold'))).toBe(true);
    // its nine board and win sheets, and its eight library moves (bow, dance, nod, sad, surprised, think, wave, yawn)
    expect(files.filter((f) => /^art\/anim\/dragon-08-mint-gold_[a-z-]+\.webp$/.test(f))).toHaveLength(18);
  });

  it('the precache list made from those files has the nine stills under their new names', () => {
    const list: string[] = buildPrecache(files);
    expect(list).toContain('./art/dragons/dragon-08-mint-gold.webp');
    expect(list.filter((f) => f.startsWith('./art/dragons/dragon-'))).toHaveLength(9);
    expect(list.filter((f) => OLD.test(f))).toEqual([]);
  });

  it('the built app has none of the old names either (files, precache.json and the scripts)', () => {
    if (!existsSync(resolve(root, 'app/dist/precache.json'))) return; // `npm test` builds first (pretest); a bare run may not have
    const built = walk('app/dist');
    expect(naming('app/dist', built)).toEqual([]);
    expect(readFileSync(resolve(root, 'app/dist/precache.json'), 'utf8')).toContain('dragon-08-mint-gold');
  });
});

describe('a player who has the old files cached gets the new ones', () => {
  const SCOPE = 'https://play.example.com/';
  type Store = Map<string, Response>;

  function setup(version: string, stores: Map<string, Store>) {
    const open = async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      const key = (r: string | Request): string => new URL(typeof r === 'string' ? r : r.url, SCOPE).href;
      return {
        match: async (r: string | Request) => store.get(key(r))?.clone(),
        put: async (r: string | Request, res: Response) => void store.set(key(r), res),
        addAll: async (list: string[]) => list.forEach((u) => store.set(key(u), new Response('precached ' + u.replace(SCOPE, './')))),
      };
    };
    const fetchSpy = vi.fn(async (request: Request) => new Response('network ' + new URL(request.url).pathname));
    const env: WorkerEnv = { caches: { open, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n), match: async () => undefined }, fetch: fetchSpy, scope: SCOPE, version, precache: ['./', './art/dragons/dragon-08-mint-gold.webp'], skipWaiting: vi.fn(), claim: vi.fn() };
    return { h: createHandlers(env), fetchSpy };
  }
  const get = (path: string): Request => new Request(SCOPE.slice(0, -1) + path);

  it('the worker\'s version changes with the renamed still, so the update makes a new cache', () => {
    const before = ['./', './art/dragons/dragon-10-periwinkle-gold.webp'];
    const after = ['./', './art/dragons/dragon-08-mint-gold.webp'];
    const bytes = (): Buffer => Buffer.from('the same picture');
    expect(versionOf(after, bytes)).not.toBe(versionOf(before, bytes));
  });

  it('old sheets and the old anim.json go with the old cache; the new names are fetched once and kept', async () => {
    const old = CACHE_PREFIX + 'old';
    const stores = new Map<string, Store>([[old, new Map([
      [SCOPE + 'art/anim/anim.json', new Response('{"slots":{"10":{}}}')],
      [SCOPE + 'art/anim/dragon-10-periwinkle-gold_idle.webp', new Response('old sheet')],
      [SCOPE + 'art/dragons/dragon-10-periwinkle-gold.webp', new Response('old still')],
    ])]]);
    const { h, fetchSpy } = setup('new', stores);
    await h.install();
    await h.activate();
    expect([...stores.keys()]).toEqual([CACHE_PREFIX + 'new']); // the cache with the old names is deleted
    // the still was precached under its new name; anim.json and the sheet are not in the new cache, so the network answers
    expect(await (await h.respond(get('/art/dragons/dragon-08-mint-gold.webp')))?.text()).toBe('precached ./art/dragons/dragon-08-mint-gold.webp');
    expect(await (await h.respond(get('/art/anim/anim.json')))?.text()).toBe('network /art/anim/anim.json');
    expect(await (await h.respond(get('/art/anim/dragon-08-mint-gold_idle.webp')))?.text()).toBe('network /art/anim/dragon-08-mint-gold_idle.webp');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    // kept on first use: the second time nothing is fetched
    expect(await (await h.respond(get('/art/anim/dragon-08-mint-gold_idle.webp')))?.text()).toBe('network /art/anim/dragon-08-mint-gold_idle.webp');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect([...(stores.get(CACHE_PREFIX + 'new')?.keys() ?? [])].filter((u) => OLD.test(u))).toEqual([]);
  });

  it('before the new worker takes over, the old worker\'s cache is not searched for the new names: they come from the network', async () => {
    const stores = new Map<string, Store>([[CACHE_PREFIX + 'old', new Map([[SCOPE + 'art/anim/dragon-10-periwinkle-gold_idle.webp', new Response('old sheet')]])]]);
    const { h, fetchSpy } = setup('old', stores);
    expect(await (await h.respond(get('/art/anim/dragon-08-mint-gold_idle.webp')))?.text()).toBe('network /art/anim/dragon-08-mint-gold_idle.webp');
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});
