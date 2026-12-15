import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';
import { COACH_WORST, HINT_WORST } from './hintWorst';
import { HINT, SHAPES, boardBox, fitProblems, lookAt, open, startLevel, type Posture } from './duoKit';

test.use({ serviceWorkers: 'block' });

// Large Text on every shape the apps run on (duoKit.ts SHAPES: the small phones, an iPad both ways and the iPhone Duo in
// its three postures, with their safe areas): every control on the play screen is wholly on the screen, not cut off by a
// box that scrolls and not under anything, with nothing scrolled first. A long sentence may scroll inside the hint or the
// coach; Mark it for me, Got it, the coach's links, Forfeit and the tools never do. Where the room under the board is too
// short for the hint (a small Android phone with its bars, the Duo cover with no margins), the hint lies over the tools
// as it does at the normal text size: the tools are put away while it is open and come back with Got it.

/** Level 200 is a 9x9 board, the one that leaves the least room under it. */
const NINE = 200;
const LONGEST_HINT = [...HINT_WORST].sort((a, b) => b.text.length - a.text.length)[0] as { key: string; text: string };
const LONGEST_COACH = [...COACH_WORST].sort((a, b) => b.text.length - a.text.length)[0] as { key: string; text: string };

/** What is wrong with the play screen now (an empty list when every control is wholly in view), and which of `names` is not shown at all. */
async function trouble(page: Page, p: Posture, before: Awaited<ReturnType<typeof boardBox>>, names: string[], things: string[], toolsMayStepAside = false): Promise<string[]> {
  const out = fitProblems(await lookAt(page, p, before, things));
  for (const name of names) if (!(await page.getByRole('button', { name, exact: true }).isVisible())) out.push(`${name} is not shown`);
  if (toolsMayStepAside && (await page.locator('.screen-play[data-hint-over]').count()) > 0) return [...new Set(out)];
  const tools = page.locator('.toolbar .tool');
  for (const tool of await tools.all()) if (!(await tool.isVisible())) out.push(`the tool ${(await tool.getAttribute('aria-label')) ?? (await tool.textContent())?.trim()} is not shown`);
  return [...new Set(out)];
}

const ME = { slot: 1, nickname: 'Sparky Scales 05', connected: true, ready: false };
/** The other player, with the longest name the game can give one. */
const OTHER = { slot: 2, nickname: 'Squishy Grumblescale 88', connected: true, ready: true };

/** Plays the server of a head-to-head match: a device, a room, the lobby, and the match as a returning player gets it. */
async function fakeMatchServer(page: Page): Promise<void> {
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/device') && route.request().method() === 'POST') return route.fulfill({ json: { deviceId: '00000000-0000-4000-8000-00000000000a', deviceKey: 'test-key', nickname: ME.nickname } });
    if (path.endsWith('/h2h/rooms')) return route.fulfill({ json: { roomCode: 'ABC234' } });
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
  await page.routeWebSocket(/\/api\/v1\/h2h\/rooms\/ABC234\/ws$/, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string };
      if (message.type === 'hello') ws.send(JSON.stringify({ type: 'welcome', roomCode: 'ABC234', you: { slot: ME.slot }, phase: 'lobby', players: [ME, OTHER] }));
      if (message.type === 'ready') ws.send(JSON.stringify({ type: 'state', regions: levelPuzzle(NINE).regions, yourMarks: Array(81).fill(0), yourHearts: 3, opponent: { name: OTHER.nickname, dragons: 0, hearts: 3, connected: true } }));
    });
  });
}

for (const shape of SHAPES) {
  const p: Posture = { ...shape, large: true };
  test.describe(`Large Text, ${shape.name}`, () => {
    test('an open hint on a 9x9 board: Mark it for me, Got it and the tools all show, with a short and the longest sentence', async ({ page }) => {
      await startLevel(page, p, NINE);
      await expect(page.locator('.toolbar .tool')).toHaveCount(5);
      const before = await boardBox(page);
      await page.getByRole('button', { name: /^Hint/ }).click();
      await expect(page.locator('.hint-panel')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Mark it for me' })).toHaveCount(1);
      await page.waitForTimeout(500);
      const found = (await trouble(page, p, before, ['Mark it for me', 'Got it'], HINT, true)).map((w) => `as the game writes it: ${w}`);
      await page.locator('.hint-text').evaluate((el, text) => void (el.textContent = text), LONGEST_HINT.text);
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
      found.push(...(await trouble(page, p, before, ['Mark it for me', 'Got it'], HINT, true)).map((w) => `${LONGEST_HINT.key} (${LONGEST_HINT.text.length} characters): ${w}`));
      expect(found, 'the open hint at Large Text').toEqual([]);
      // Got it closes the hint, and every tool is back on the screen.
      await page.getByRole('button', { name: 'Got it', exact: true }).click();
      await expect(page.locator('.hint-panel')).toHaveCount(0);
      expect(await trouble(page, p, before, [], ['.toolbar']), 'the tools after Got it').toEqual([]);
    });

    test('Tutorial 1: Played before? Link a device (first tip), then Skip the tips (second tip), and the tools all show, with a short and the longest tip', async ({ page }) => {
      await open(page, p, null);
      await page.getByRole('button', { name: /Play tutorial 1/ }).click();
      await expect(page.locator('.coach-text')).toContainText('Every row and every column');
      await page.waitForTimeout(800);
      const before = await boardBox(page);
      const things = ['.coach-bubble', '.toolbar'];
      // The first tip has no Skip the tips (the header skips the tutorial); Played before? Link a device is there.
      await expect(page.getByRole('button', { name: 'Skip the tips' })).toHaveCount(0);
      const first = ['Played before? Link a device'];
      const found = (await trouble(page, p, before, first, things)).map((w) => `coach.rows: ${w}`);
      await page.locator('.coach-text .typewriter').evaluate((el, text) => {
        el.innerHTML = '<span class="sr-only"></span><span aria-hidden="true"></span><span aria-hidden="true" class="typewriter-rest"></span>';
        (el.children[0] as HTMLElement).textContent = text;
        (el.children[1] as HTMLElement).textContent = text;
      }, LONGEST_COACH.text);
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
      found.push(...(await trouble(page, p, before, first, things)).map((w) => `${LONGEST_COACH.key} (${LONGEST_COACH.text.length} characters): ${w}`));
      expect(found, 'the first tip at Large Text').toEqual([]);
      // From the second tip on, Skip the tips shows next to it and both fit.
      await page.getByRole('gridcell').nth(levelPuzzle(1).solution[0] as number).dblclick();
      await expect(page.getByRole('button', { name: 'Skip the tips' })).toHaveCount(1);
      await page.waitForTimeout(800);
      expect((await trouble(page, p, before, ['Skip the tips', 'Played before? Link a device'], things)).map((w) => `second tip: ${w}`), 'the second tip at Large Text').toEqual([]);
    });

    test('a head-to-head match on a 9x9 board: Forfeit shows', async ({ page }) => {
      await fakeMatchServer(page);
      await open(page, p, null);
      await page.getByRole('button', { name: /Play a friend/i }).first().click();
      await page.getByRole('button', { name: 'Create a room' }).click();
      await page.getByRole('button', { name: 'I’m ready' }).click();
      await expect(page.getByRole('gridcell')).toHaveCount(81);
      await expect(page.locator('.h2h-bar')).toContainText(OTHER.nickname);
      await page.waitForTimeout(400);
      const before = await boardBox(page);
      expect(await trouble(page, p, before, ['Forfeit'], ['.h2h-bar']), 'the match at Large Text').toEqual([]);
    });
  });
}
