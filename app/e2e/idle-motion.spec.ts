import { expect, test, type Page } from '@playwright/test';
import { IDLE_BREATH_MS } from '../src/brand/breath';

// A level nobody touches must stay cheap on a phone. Every running CSS animation makes the WebView draw a frame sixty
// times a second, so while the player is not playing, only the placed dragons' breathing may run, and only in ways the
// compositor can do alone, and only for a few seconds after the last touch (IDLE_BREATH_MS):
//   - only transform and opacity change (no layout, paint or filter work per frame),
//   - no running animation sits inside a filter, blend mode or backdrop filter (the browser would have to redo that
//     whole group on every frame, which is what the old drop-shadow on the dragon box did),
//   - Reduce motion (the device setting and the app's own) stops every one of them,
//   - after IDLE_BREATH_MS without a touch, and while the dragons are asleep, they keep still until the next touch,
//   - the app in the background, a sheet and the pause cover stop every animation behind them, not only the loops.
test.use({ serviceWorkers: 'block' });

const ZERO = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const SAVE = { unlocked: 40, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: ZERO, progressUpdatedAt: 0, syncedStats: ZERO, campaignVersion: 3 };
const PLACED = 3;
/** The properties a loop may change: the compositor moves these without painting. */
const CHEAP = new Set(['transform', 'opacity', 'rotate', 'scale', 'translate']);

interface Loop {
  name: string;
  target: string;
  props: string[];
  state: string;
  /** The first ancestor of the target that has a filter, backdrop filter or blend mode, if any (a filter on the target itself is fine: it is drawn once and only moved). */
  inside: string | null;
}

async function open(page: Page, extras: Record<string, unknown> = {}): Promise<void> {
  await page.setViewportSize({ width: 393, height: 759 });
  await page.addInitScript(
    ([save, more]) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'], ...(more as object) }));
    },
    [SAVE, extras] as const,
  );
  await page.goto('/');
  await page.getByRole('button', { name: /^Play level/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  // A first tap makes the game save the board; the saved solution then says where the dragons go.
  await page.getByRole('gridcell').nth(0).click();
  await expect.poll(() => solution(page)).not.toBeNull();
  const sol = (await solution(page)) as { n: number; sol: number[] };
  for (let row = 0; row < PLACED; row++) {
    await page.getByRole('gridcell').nth(row * sol.n + (sol.sol[row] as number)).dblclick();
    await page.waitForTimeout(450);
  }
  await expect(page.locator('.board .dragon')).toHaveCount(PLACED);
  await page.waitForTimeout(1500); // the pop-in has finished and the resting pictures are in
}

const solution = (page: Page): Promise<{ n: number; sol: number[] } | null> =>
  page.evaluate(() => {
    const save = JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}') as { levels?: Record<string, { puzzle?: { n: number; solution: number[] } }> };
    for (const level of Object.values(save.levels ?? {})) if (level.puzzle?.solution?.length) return { n: level.puzzle.n, sol: level.puzzle.solution };
    return null;
  });

/** Every CSS animation that never ends, with what it moves and what it sits inside. */
const loops = (page: Page, include: 'running' | 'all' = 'running'): Promise<Loop[]> =>
  page.evaluate((which) => {
    const describe = (el: Element): string => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : ''}`;
    return document
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation)
      .filter((a) => a.effect?.getComputedTiming().iterations === Infinity && (which === 'all' || a.playState === 'running'))
      .map((a) => {
        const target = (a.effect as KeyframeEffect).target as Element;
        const props = new Set<string>();
        for (const frame of (a.effect as KeyframeEffect).getKeyframes()) for (const key of Object.keys(frame)) if (!['offset', 'easing', 'composite', 'computedOffset'].includes(key)) props.add(key);
        let inside: string | null = null;
        for (let el: Element | null = target.parentElement; el && el !== document.documentElement; el = el.parentElement) {
          const cs = getComputedStyle(el);
          if (cs.filter !== 'none' || cs.backdropFilter !== 'none' || cs.mixBlendMode !== 'normal') {
            inside = describe(el);
            break;
          }
        }
        return { name: a.animationName, target: describe(target), props: [...props], state: a.playState, inside };
      });
  }, include);

/** Every CSS animation running now (one-off or loop), outside the open sheet if any, as "name on target". */
const running = (page: Page, within = 'html'): Promise<string[]> =>
  page.evaluate(
    (scope) =>
      document
        .getAnimations()
        .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.playState === 'running')
        .map((a) => ({ name: a.animationName, target: (a.effect as KeyframeEffect).target as Element }))
        .filter(({ target }) => target.closest(scope) && !target.closest('.sheet-backdrop'))
        .map(({ name, target }) => `${name} on ${target.tagName.toLowerCase()}.${String(target.className)}`),
    within,
  );

/** What the page sees when the phone puts the app in the background or brings it back. */
const setHidden = (page: Page, hidden: boolean): Promise<void> =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

// One resting dragon breathes by itself, so with PLACED dragons on the board there are PLACED loops and no more: no
// loop for the board, the tiles, the clock or anything else while nothing is touched.
const MAX_AWAKE = PLACED;

test('untouched for 5 s, only the placed dragons breathe, and only with transform and opacity', async ({ page }) => {
  await open(page);
  await page.waitForTimeout(5000);
  const now = await loops(page);
  expect(now.length, JSON.stringify(now)).toBeLessThanOrEqual(MAX_AWAKE);
  for (const loop of now) {
    expect(loop.props.filter((p) => !CHEAP.has(p)), `${loop.name} on ${loop.target} moves more than transform and opacity`).toEqual([]);
  }
});

test('no running loop sits inside a filter, blend mode or backdrop filter', async ({ page }) => {
  await open(page);
  const now = await loops(page);
  expect(now.length).toBeGreaterThan(0);
  expect(now.filter((l) => l.inside), 'these loops make the browser redo a whole filtered group on every frame').toEqual([]);
});

test(`after ${IDLE_BREATH_MS / 1000} s without a touch the dragons keep still, and the next touch or key starts the breathing again`, async ({ page }) => {
  await open(page);
  expect((await loops(page)).length).toBeGreaterThan(0);
  await expect.poll(async () => (await loops(page)).length, { timeout: IDLE_BREATH_MS + 2000 }).toBe(0);
  await expect(page.locator('html')).toHaveAttribute('data-still', '1');
  expect(await running(page)).toEqual([]);
  // A pointer on the page, away from the board: nothing is played, the dragons only wake up.
  await page.mouse.move(4, 4);
  await page.mouse.move(12, 8);
  await expect(page.locator('html')).not.toHaveAttribute('data-still');
  expect((await loops(page)).length).toBe(PLACED);
  await expect.poll(async () => (await loops(page)).length, { timeout: IDLE_BREATH_MS + 2000 }).toBe(0);
  await page.keyboard.press('Shift');
  expect((await loops(page)).length).toBe(PLACED);
});

test('asleep (two minutes without a move), the dragons keep still even after a touch, and the z stays in sight', async ({ page }) => {
  await open(page);
  // The game clock decides when the dragons sleep; move the page's clock past that.
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 130_000;
  });
  await expect(page.locator('.board .dragon[data-rest=sleep]')).toHaveCount(PLACED, { timeout: 10_000 });
  await page.mouse.move(4, 4); // a touch that is not a move: the page wakes, the dragons sleep on
  await expect(page.locator('html')).not.toHaveAttribute('data-still');
  await page.waitForTimeout(800);
  expect(await loops(page)).toEqual([]);
  const z = await page.locator('.board .dragon[data-rest=sleep] .z:not(.z2)').evaluateAll((els) => els.map((el) => Number(getComputedStyle(el).opacity)));
  expect(z).toHaveLength(PLACED);
  for (const o of z) expect(o).toBeGreaterThan(0.5);
});

test.describe('Reduce motion', () => {
  test('the device setting stops every loop', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.waitForTimeout(1000);
    expect(await loops(page, 'all')).toEqual([]);
  });

  test("the app's own setting stops every loop, even with the device asking for motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(page, { prefs: { tool: 'tap', leftHanded: false, textSize: 'normal', motion: 'reduce', volume: 1, music: true, musicVolume: 1, relaxed: false } });
    await page.waitForTimeout(1000);
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
    expect(await loops(page, 'all')).toEqual([]);
  });
});

test('the loops stop while the app is in the background and while a sheet covers the board', async ({ page }) => {
  await open(page);
  expect((await loops(page)).length).toBeGreaterThan(0);

  await page.evaluate(() => {
    document.documentElement.dataset.away = '1'; // what platform/away.ts sets when Capacitor reports a pause
  });
  expect(await loops(page)).toEqual([]);
  await page.evaluate(() => {
    delete document.documentElement.dataset.away;
  });
  expect((await loops(page)).length).toBeGreaterThan(0);

  await page.getByRole('button', { name: /^Restart/ }).click(); // asks "Start over?" in a sheet over the board
  await expect(page.locator('.sheet-backdrop')).toBeVisible();
  expect(await loops(page)).toEqual([]);
  expect(await running(page), 'nothing behind the sheet moves').toEqual([]);
});

test('the pause cover stops every animation on the board', async ({ page }) => {
  await open(page);
  expect((await running(page, '.board-wrap')).length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.pause-cover')).toBeVisible();
  expect(await running(page, '.board-wrap')).toEqual([]);
});

test('with the page hidden nothing moves at all, the paused clock included, and it all picks up when the page is back', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.hud .time.paused')).toBeVisible();
  expect((await running(page)).filter((a) => a.startsWith('pauseblink '))).toHaveLength(1);
  await setHidden(page, true);
  await expect(page.locator('html')).toHaveAttribute('data-away', '1');
  expect(await running(page)).toEqual([]);
  await setHidden(page, false);
  await expect(page.locator('html')).not.toHaveAttribute('data-away');
  expect((await running(page)).length).toBeGreaterThan(0);
});

// A new player's first level: the coach's egg wobbles (rotate only) and the coach's square pulses until it is used.
test('the coach egg wobbles with transform only, and waits while the app is away or a sheet is open', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 759 });
  await page.goto('/');
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.locator('.coach-text')).toContainText('Every row and every column');
  const egg = async (): Promise<string[]> => (await loops(page)).filter((l) => l.name === 'egg-wobble').map((l) => `${l.props.join('+')}|${l.inside ?? ''}`);
  expect(await egg()).toEqual(['transform|']);
  await page.evaluate(() => {
    document.documentElement.dataset.away = '1';
  });
  expect(await egg()).toEqual([]);
  await page.evaluate(() => {
    delete document.documentElement.dataset.away;
  });
  expect(await egg()).toEqual(['transform|']);
  await page.getByRole('gridcell').last().click(); // a mark on the board, so Restart has something to ask about
  await page.getByRole('button', { name: /^Restart/ }).click();
  await expect(page.locator('.sheet-backdrop')).toBeVisible();
  expect(await egg()).toEqual([]);
});
