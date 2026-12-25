import { expect, test } from '@playwright/test';
import { startLevel, type Posture } from './duoKit';

test.use({ serviceWorkers: 'block' });

// At Large Text the five tool names ("Restart", and "Resume" while paused) stay on one line, from the smallest phones
// to the folded Duo: a name broken in the middle of the word was seen on the Duo's closed screen.
const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const SHAPES: Posture[] = [
  { name: 'phone 320 wide', w: 320, h: 568, inset: NONE, large: true, plain: true },
  { name: 'phone 360 wide', w: 360, h: 640, inset: NONE, large: true, plain: true },
  { name: 'phone 390 wide', w: 390, h: 844, inset: NONE, large: true, plain: true },
  { name: 'Duo, closed screen', w: 905, h: 1316, inset: NONE, large: true },
];

for (const shape of SHAPES) {
  test(`${shape.name}: every tool name is on one line at Large Text, also while paused`, async ({ page }) => {
    await startLevel(page, shape, 21);
    for (const paused of [false, true]) {
      if (paused) await page.getByRole('button', { name: 'Pause' }).click();
      const tall = await page.locator('.tool .label').evaluateAll((labels) =>
        labels.filter((el) => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).fontSize) * 1.8).map((el) => el.textContent),
      );
      expect(tall, `tool names broken over two lines${paused ? ' while paused' : ''}`).toEqual([]);
    }
  });
}
