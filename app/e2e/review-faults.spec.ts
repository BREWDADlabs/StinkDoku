import { expect, test, type Page } from '@playwright/test';

// Things only a real browser shows: the last puff's burst behind a sheet, the color under a chain hint's dead end,
// the ground behind Back, and the words on the picture buttons.
test.use({ serviceWorkers: 'block', viewport: { width: 393, height: 852 } });
const ZERO = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: ZERO, progressUpdatedAt: 0, syncedStats: ZERO, campaignVersion: 3 };

async function open(page: Page): Promise<void> {
  await page.addInitScript((save) => {
    if (localStorage.getItem('stinky-seen-how')) return;
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set', 'chain'] }));
  }, SAVE);
  await page.goto('/');
}

test('out of puff: the counter behind the sheet shows no full puff', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /Play level 2/ }).click();
  const cells = page.getByRole('gridcell');
  await cells.first().click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}').levels?.[12]?.puzzle);
  const wrong = await page.evaluate(() => {
    const { n, solution } = JSON.parse(localStorage.getItem('stinky-dragons-v2') ?? '{}').levels[12].puzzle as { n: number; solution: number[] };
    return [1, 2, 3].map((r) => r * n + (((solution[r] as number) + 1) % n));
  });
  for (const i of wrong) {
    await cells.nth(i).dblclick();
    await page.waitForTimeout(600);
  }
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.hud .puffs').first()).toHaveAttribute('aria-label', /^0 /);
  await expect.poll(() => page.locator('.hud svg.puff .pop').evaluateAll((all) => all.map((e) => getComputedStyle(e).opacity))).not.toContain('1');
});

test('a dead end in a hint keeps the area color in the middle of its squares', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /Play level 2/ }).click();
  const tile = page.getByRole('gridcell').first();
  await expect(tile).toBeVisible();
  for (const dark of [false, true]) {
    const spread = await tile.evaluate((e, on) => {
      document.documentElement.classList.toggle('dark', on);
      const el = e.closest('.tile') ?? e;
      (el as HTMLElement).style.transition = 'none'; // the finished look, not the first frame of a fade
      el.classList.add('hint-dead');
      const shadow = getComputedStyle(el).boxShadow;
      return { shadow, size: el.getBoundingClientRect().width };
    }, dark);
    const rings = [...spread.shadow.matchAll(/0px 0px 0px ([\d.e+]+)px/g)].map((m) => Number(m[1]));
    expect(rings.length).toBeGreaterThan(0);
    expect(Math.max(...rings), spread.shadow).toBeLessThan(spread.size / 4);
  }
});

test('the strip behind Back wears the page’s ground, lined up with it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /Settings/ }).first().click();
  const strip = page.locator('.top-back-ground');
  await expect(strip).toHaveCount(1);
  const [ground, page_] = await page.evaluate(() => {
    const look = (el: Element) => {
      const s = getComputedStyle(el, '::before');
      return [s.position, s.backgroundImage, s.backgroundSize, s.opacity, s.top, s.left];
    };
    return [look(document.querySelector('.top-back-ground') as Element), look(document.body)];
  });
  expect(page_?.[1]).toContain('ground-');
  expect(ground).toEqual(page_);
});

test('the words on a picture button sit in the middle of its face', async ({ page }) => {
  await open(page);
  // The face is the picture without its outline (3px) and its outline and ledge below (6px); the words may be 1.5px off.
  const off = await page.locator('.screen-home .btn:not(.btn-text)').evaluateAll((all) =>
    all.map((e) => {
      const words = document.createRange();
      words.selectNodeContents(e);
      const w = words.getBoundingClientRect();
      const b = e.getBoundingClientRect();
      return w.top + w.height / 2 - (b.top + 3 + b.bottom - 6) / 2;
    }),
  );
  expect(off.length).toBeGreaterThan(1);
  for (const o of off) expect(Math.abs(o), JSON.stringify(off)).toBeLessThanOrEqual(1.5);
});
