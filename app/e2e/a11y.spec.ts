import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockFriends, newWorld, openFriends, openWaiting } from './friendsKit';

// Accessibility: axe on every screen in light and dark (no serious or critical issues), and tap targets of at least 44 px
// (board squares at least 30 px). A veteran save, so no lessons or coach get in the way.
const DONE = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { done: true, stars: 2, seconds: 40 }]));
const SAVE = {
  unlocked: 12,
  levels: DONE(11),
  daily: {},
  streak: 0,
  lastDaily: '',
  race: {},
  raceResult: null,
  stats: { games: 11, stars: 22, bestStreak: 0, totalTime: 440, wins: 55 },
  progressUpdatedAt: 0,
  syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 },
  campaignVersion: 3,
};

async function start(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((save) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-friends-live', '1'); // Friends Live is a tester-menu switch, off by default
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
  await page.goto('/');
}

/** Opens a screen from Home by its button, and returns to Home with the back button of the screen. */
const SCREENS: { name: string; open: string; heading: RegExp }[] = [
  { name: 'levels', open: 'All levels', heading: /Levels/i },
  { name: 'how to play', open: 'Dragon School', heading: /Dragon School/i },
  { name: 'daily', open: 'Play today’s daily', heading: /Daily puzzle/i },
  { name: 'friends offline', open: 'Play a friend', heading: /Play a friend/i },
  { name: 'scrapbook', open: 'Scrapbook', heading: /Scrapbook/i },
  { name: 'dragons', open: 'Dragons', heading: /Meet the dragons/i },
  { name: 'stats', open: 'Stats', heading: /Stats/i },
  { name: 'settings', open: 'Settings', heading: /Settings/i },
];

async function check(page: Page, label: string): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.any[0]?.message ?? ''}`)).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test(`axe: home and every screen, ${theme}`, async ({ page }) => {
    await start(page, theme);
    await expect(page.getByRole('button', { name: /Play level 2/ })).toBeVisible();
    await check(page, `home ${theme}`);
    for (const s of SCREENS) {
      await page.getByRole('button', { name: s.open }).first().click();
      await expect(page.getByRole('heading', { name: s.heading }).first()).toBeVisible();
      await check(page, `${s.name} ${theme}`);
      await page.goto('/');
      await expect(page.getByRole('button', { name: /Play level 2/ })).toBeVisible();
    }
  });
}

// Friends with its switches, note, dots and a disabled swords button; the challenger's waiting screen; and the
// invitation sheet. The server is played by the test (friendsKit.ts). Settings, with its Friends and privacy group,
// is in the loop above.
for (const theme of ['light', 'dark'] as const) {
  test(`axe: friends, the waiting screen and the invitation sheet, ${theme}`, async ({ page }) => {
    const world = newWorld();
    await mockFriends(page, world);
    await start(page, theme);
    await openFriends(page);
    await expect(page.locator('.presence')).toHaveCount(2);
    await expect(page.locator('[data-note="privacy"]')).toBeVisible();
    await check(page, `friends ${theme}`);
    await openWaiting(page);
    await check(page, `waiting ${theme}`);
    await page.getByRole('button', { name: 'Cancel' }).click(); // back on Friends, nothing left set aside
    await expect(page.locator('.friend-code')).toBeVisible();

    world.invites = [{ roomCode: 'DEF567', fromNickname: 'Zippy Emberpuff 12' }];
    await page.goto('/');
    await openFriends(page);
    await expect(page.getByRole('dialog')).toContainText('Zippy Emberpuff 12 wants to race you!');
    await page.evaluate(() => Promise.all((document.querySelector('.sheet') as HTMLElement).getAnimations().map((anim) => anim.finished))); // the sheet has slid in
    await check(page, `invitation sheet ${theme}`);
  });
}

test('axe: a board, light', async ({ page }) => {
  await start(page, 'light');
  await page.getByRole('button', { name: /Play level 2/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await check(page, 'play');
});

test('tap targets are at least 44 px (board squares at least 30 px)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await start(page, 'light');
  const small = async (label: string): Promise<string[]> =>
    page.evaluate((where) => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input, [role=switch], [role=radio], [role=gridcell]')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || el.closest('[inert]')) continue;
        const min = el.getAttribute('role') === 'gridcell' ? 30 : 44;
        if (r.width < min - 0.5 || r.height < min - 0.5) out.push(`${where}: ${el.textContent?.trim().slice(0, 20) || el.getAttribute('aria-label')} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    }, label);
  const problems: string[] = [...(await small('home'))];
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: /settings/i })).toBeVisible();
  problems.push(...(await small('settings')));
  await page.getByRole('button', { name: /^(Back|Close)$/ }).first().click();
  await page.getByRole('button', { name: /Play level 2/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  problems.push(...(await small('play')));
  expect(problems).toEqual([]);
});
