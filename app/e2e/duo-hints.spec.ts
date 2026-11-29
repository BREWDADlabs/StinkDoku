import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';
import { POSTURES, LEVEL_399, boardBox, chainBoard, expectFits, HINT, lookAt, open, overlaps, startLevel, tapCell, type Posture } from './duoKit';

test.use({ serviceWorkers: 'block' });

// A hint, the coach and a dragon's bubble on the iPhone Duo in each posture (docs/DEVICE_SUPPORT.md). None of them may
// make the page taller than the screen, cut off the "Level N" row, move the board, or lie over a control. The safe areas
// are the ones in duo-postures.spec.ts (the inner screen on its side was never measured).
async function chainHints(page: Page, p: Posture): Promise<void> {
  await startLevel(page, p, LEVEL_399);
  await chainBoard(page);
  const before = await boardBox(page);
  await page.getByRole('button', { name: /^Hint/ }).click();
  await expect(page.locator('.hint-panel')).toBeVisible();
  await page.waitForTimeout(500);
  const look = await lookAt(page, p, before, HINT);
  expectFits(look, 'the chain hint as the game writes it', overlaps(p));
  // The longest sentences the game can say are tried in hint-worst.spec.ts. Where the tools show they are reachable (checked
  // above); on a short screen they are put under the hint until Got it.
  if (!look.toolsShown) expect(p.h, 'the tools are only put away on a short screen').toBeLessThan(700);
  await expect(page.getByRole('button', { name: 'Got it' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark it for me' })).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.locator('.hint-panel')).toHaveCount(0);
  expectFits(await lookAt(page, p, before, []), 'after Got it');
}

async function bubbleOn9x9(page: Page, p: Posture): Promise<void> {
  await startLevel(page, p, LEVEL_399);
  const { solution, n } = levelPuzzle(LEVEL_399);
  await tapCell(page, solution[0] as number, true);
  const before = await boardBox(page);
  await tapCell(page, ((solution[0] as number) + 3) % n, true); // a second dragon in the same row
  await expect(page.locator('.speech')).toBeVisible();
  await page.waitForTimeout(400);
  expectFits(await lookAt(page, p, before, ['.speech', '.toolbar']), 'the wrong-dragon bubble');
}

async function tutorial1(page: Page, p: Posture): Promise<void> {
  await open(page, p, null);
  await page.getByRole('button', { name: /Play tutorial 1/ }).click();
  await expect(page.locator('.coach-text')).toContainText('Every row and every column');
  await page.waitForTimeout(800);
  const before = await boardBox(page);
  const things = ['.coach-bubble', '.toolbar'];
  expectFits(await lookAt(page, p, before, things), 'the coach');
  const puzzle = levelPuzzle(1);
  const first = puzzle.solution[0] as number;
  await page.getByRole('gridcell').nth(first).dblclick();
  await expect(page.locator('.coach-text')).toContainText('Nice! Next row.');
  await expect(page.locator('.speech')).toHaveCount(0, { timeout: 10_000 }); // the dragon's placing bubble has gone
  expectFits(await lookAt(page, p, before, things), 'the coach after the first dragon');
  await page.getByRole('gridcell').nth((first + 1) % puzzle.n).dblclick(); // a second dragon in the same row
  await expect(page.locator('.speech')).toContainText(/already has its dragon|Too close/);
  await page.waitForTimeout(400);
  expectFits(await lookAt(page, p, before, [...things, '.speech']), 'the wrong-dragon bubble in the tutorial');
}

for (const p of POSTURES) {
  test.describe(`iPhone Duo hints, ${p.name} (${p.w}x${p.h})`, () => {
    test('the chain hint on a 9x9 board fits', ({ page }) => chainHints(page, p));
    for (const [size, stored] of [['5x5', 12], ['7x7', 100], ['9x9', 200]] as const) {
      test(`a hint on a fresh ${size} board fits`, async ({ page }) => {
        await startLevel(page, p, stored);
        const before = await boardBox(page);
        await page.getByRole('button', { name: /^Hint/ }).click();
        await expect(page.locator('.hint-panel')).toBeVisible();
        await page.waitForTimeout(500);
        expectFits(await lookAt(page, p, before, HINT), `a hint on a ${size} board`, overlaps(p));
      });
    }
    test('the wrong-dragon bubble on a 9x9 board fits', ({ page }) => bubbleOn9x9(page, p));
    test('Tutorial 1: the coach, the first dragon and the wrong-dragon bubble fit and the board stays put', ({ page }) => tutorial1(page, p));
  });
}
