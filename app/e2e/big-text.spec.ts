import { expect, test, type Browser } from '@playwright/test';
import { SHAPES, boardBox, fitProblems, lookAt, startLevel, type Posture } from './duoKit';

test.use({ serviceWorkers: 'block' });

// Large Text makes the words bigger and nothing else: the board is the same size as at the normal text size on every
// screen the apps run on (phones, an iPad both ways, and the iPhone Duo in its three postures), and the play screen
// still fits. The 9x9 board is the one that needs the most room, so its squares are measured. The shapes are in duoKit.ts.

/** Level 200 is a 9x9 board. */
const NINE = 200;

/** The width of one square of the 9x9 board, and what does not fit on the play screen (an empty list when it all fits). */
async function measure(browser: Browser, baseURL: string | undefined, p: Posture): Promise<{ square: number; trouble: string[] }> {
  const context = await browser.newContext({ serviceWorkers: 'block', baseURL });
  const page = await context.newPage();
  await startLevel(page, p, NINE);
  const square = await page.getByRole('gridcell').first().evaluate((el) => el.getBoundingClientRect().width);
  const before = await boardBox(page);
  const trouble = fitProblems(await lookAt(page, p, before, ['.toolbar']));
  await context.close();
  return { square, trouble };
}

for (const shape of SHAPES) {
  test(`${shape.name}: the 9x9 board is as big at Large Text as at the normal size, and the play screen fits`, async ({ browser, baseURL }) => {
    const normal = await measure(browser, baseURL, shape);
    const large = await measure(browser, baseURL, { ...shape, large: true });
    test.info().annotations.push({ type: '9x9 square (px)', description: `normal ${normal.square.toFixed(1)}, large ${large.square.toFixed(1)}` });
    expect(large.square, 'a 9x9 square at Large Text (px)').toBeCloseTo(normal.square, 0);
    expect(large.trouble, 'the play screen at Large Text').toEqual([]);
  });
}
