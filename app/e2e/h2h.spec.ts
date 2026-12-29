import { expect, test, type Page } from '@playwright/test';

// Two browsers play a head-to-head match against the local Worker (npm run db:local, npm run app:build, npm run dev,
// then E2E_URL=http://127.0.0.1:8787 npx playwright test h2h): create a room, join it, both ready, the countdown,
// the board, and a forfeit that gives the other player the win.
async function open(page: Page): Promise<void> {
  // An existing save, so the room size opens on 9x9 (a truly new save opens on 6x6; see h2hDefaultSize).
  await page.addInitScript(() => {
    localStorage.setItem('stinky-seen-how', '1');
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('stinky-dragons-v2', JSON.stringify({ unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 }));
    }
  });
  await page.goto('/#/');
  await page.getByRole('button', { name: /Play a friend/i }).first().click();
  await expect(page.getByRole('heading', { name: 'Play a friend' })).toBeVisible();
}

test('two players: create, join, ready, play, forfeit, result', async ({ browser }) => {
  test.skip(!process.env.E2E_URL, 'needs the local Worker: set E2E_URL=http://127.0.0.1:8787 (see the comment above)');
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await open(a);
  await open(b);

  await a.getByRole('button', { name: 'Create a room' }).click();
  const code = (await a.locator('.code-display').first().textContent())?.trim() ?? '';
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  await b.getByLabel('Room code').fill(code);
  await b.getByRole('button', { name: 'Join with code' }).click();
  await expect(b.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  await expect(a.getByRole('heading', { name: 'Lobby' })).toBeVisible();

  await a.getByRole('button', { name: /ready/i }).click();
  await b.getByRole('button', { name: /ready/i }).click();

  await expect(a.getByRole('grid')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByRole('grid')).toBeVisible({ timeout: 20_000 });
  // A room is 9x9 unless the host picks a smaller board, and the header names the match, not a level.
  await expect(a.getByRole('gridcell')).toHaveCount(81);
  await expect(a.getByRole('heading', { name: 'Head to head' })).toBeVisible();
  const layout = (page: Page): Promise<string> => page.getByRole('gridcell').evaluateAll((cells) => cells.map((c) => (c.getAttribute('aria-label') ?? '').replace(/^.*colored area (\d+).*$/, '$1')).join(','));
  const first = await layout(a);
  expect(await layout(b)).toBe(first);

  await a.getByRole('button', { name: 'Forfeit' }).first().click();
  await a.getByRole('button', { name: 'Forfeit' }).last().click();
  await expect(b.getByText('You win!')).toBeVisible({ timeout: 15_000 });
  await expect(a.getByText('You lost')).toBeVisible({ timeout: 15_000 });

  // A rematch deals a different board from the pool.
  await a.getByRole('button', { name: /rematch/i }).first().click();
  await b.getByRole('button', { name: /rematch/i }).first().click();
  await expect(a.getByRole('gridcell')).toHaveCount(81, { timeout: 20_000 });
  await expect.poll(() => layout(a), { timeout: 20_000 }).not.toBe(first);
  await expect(a.getByRole('dialog')).toHaveCount(0); // the last result does not cover the new board
});

test('the host can pick a smaller board', async ({ browser }) => {
  test.skip(!process.env.E2E_URL, 'needs the local Worker: set E2E_URL=http://127.0.0.1:8787 (see the comment above)');
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await open(a);
  await open(b);
  await a.getByRole('radio', { name: '7×7' }).click();
  await a.getByRole('button', { name: 'Create a room' }).click();
  await expect(a.getByRole('button', { name: 'Share code' })).toBeVisible();
  const code = (await a.locator('.code-display').first().textContent())?.trim() ?? '';
  await b.getByLabel('Room code').fill(code);
  await b.getByRole('button', { name: 'Join with code' }).click();
  await expect(a.getByRole('button', { name: 'Share code' })).toHaveCount(0);
  await a.getByRole('button', { name: /ready/i }).click();
  await b.getByRole('button', { name: /ready/i }).click();
  await expect(b.getByRole('gridcell')).toHaveCount(49, { timeout: 20_000 });
});
