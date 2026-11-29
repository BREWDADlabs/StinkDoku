import { expect, test, type Page } from '@playwright/test';
import { LESSONS } from '../src/core/lessons';
import { levelPuzzle } from '../src/core/levels';
import { COACH_WORST, HINT_WORST, SCHOOL_CLEAR, VOICE_WORST } from './hintWorst';
import { HINT, LEVEL_399, PLAIN_POSTURES, POSTURES, boardBox, chainBoard, fitProblems, lookAt, open, overlaps, save, startLevel, type Posture } from './duoKit';

test.use({ serviceWorkers: 'block' });

// The longest sentences the game can say (hintWorst.ts: every hint kind, the coach and a Dragon School line, with the longest
// dragon name and opening line) on the iPhone Duo in each posture and on the small phones and the tablet the apps run on, at
// the normal text size and Large Text. The page must not be taller than the screen, the "Level N" row must be whole, the
// board must not move, every button must be wholly on the screen with nothing scrolled (only a sentence may scroll in its box), no sentence
// may be cut off, and a hint must not lie over the board's squares.

/** Puts the sentence (and the dragon's opening line above it, when the panel shows one) into the open hint panel. */
async function setHintWords(page: Page, text: string): Promise<void> {
  await page.evaluate(([tx, voice]) => {
    const set = (sel: string, to: string): void => void document.querySelectorAll(sel).forEach((el) => void (el.textContent = to));
    set('.hint-text', tx as string);
    set('.hint-voice strong', (voice as { name: string }).name);
    set('.hint-voice-line', (voice as { line: string }).line);
  }, [text, VOICE_WORST] as const);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
}

/**
 * Every hint sentence the game can say at its longest (hintWorst.ts, found by walking the hints over the whole game), with
 * the longest dragon name and opening line above it, in the open hint of a 9x9 chain game. All the cases are tried and
 * all the trouble reported together, so one run shows every sentence that does not fit.
 */
async function worstHints(page: Page, p: Posture): Promise<void> {
  await startLevel(page, p, LEVEL_399);
  await chainBoard(page);
  const before = await boardBox(page);
  await page.getByRole('button', { name: /^Hint/ }).click();
  await expect(page.locator('.hint-panel')).toBeVisible();
  await page.waitForTimeout(500);
  const trouble: string[] = [];
  let scrolls = 0;
  for (const { key, text } of HINT_WORST) {
    await setHintWords(page, text);
    const look = await lookAt(page, p, before, HINT);
    trouble.push(...fitProblems(look, overlaps(p)).map((w) => `${key} (${text.length} characters): ${w}`));
    if (look.panelScroll > 0) scrolls += 1;
    // At the normal text size the tools are put away under an open hint on a short screen: the hint lies over them, never
    // over the board. At Large Text they always stay (large-controls.spec.ts).
    if (!look.toolsShown && (p.large || p.h >= 700)) trouble.push(`${key}: the tools are put away`);
    for (const name of ['Got it', 'Mark it for me']) if (!(await page.getByRole('button', { name }).isVisible())) trouble.push(`${key}: ${name} is not visible`);
  }
  // How many of the sentences need the panel to scroll inside itself (allowed: the page never scrolls), for the test report.
  test.info().annotations.push({ type: 'sentences that scroll inside the hint panel', description: `${scrolls} of ${HINT_WORST.length}` });
  expect(trouble, 'the longest hint sentences').toEqual([]);
}

/** The longest coach lines (Tutorials 1 to 10) in the coach of Tutorial 1, and the real "clear the scratch" line after a real scratch. */
async function worstCoach(page: Page, p: Posture): Promise<void> {
  await open(page, p, null);
  await page.getByRole('button', { name: /Play tutorial 1/ }).click();
  await expect(page.locator('.coach-text')).toContainText('Every row and every column');
  await page.waitForTimeout(800);
  const before = await boardBox(page);
  const things = ['.coach-bubble', '.toolbar'];
  const trouble: string[] = [];
  const first = levelPuzzle(1).solution[0] as number;
  // The real thing: a scratch on the square a dragon belongs on makes the coach say coach.clear.
  await page.getByRole('gridcell').nth(first).click();
  await expect(page.locator('.coach-text')).toContainText('A dragon belongs on this scratched square');
  await page.waitForTimeout(300);
  trouble.push(...fitProblems(await lookAt(page, p, before, things)).map((w) => `coach.clear as the game shows it: ${w}`));
  for (const { key, text } of COACH_WORST) {
    await page.locator('.coach-text .typewriter').evaluate((el, tx) => void (el.innerHTML = `<span class="sr-only"></span><span aria-hidden="true"></span><span aria-hidden="true" class="typewriter-rest"></span>`, (el.children[0] as HTMLElement).textContent = tx, (el.children[1] as HTMLElement).textContent = tx), text);
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    trouble.push(...fitProblems(await lookAt(page, p, before, things)).map((w) => `${key} (${text.length} characters): ${w}`));
  }
  expect(trouble, 'the longest coach lines').toEqual([]);
}

/**
 * The Dragon School line "A dragon belongs on the outlined square. Tap it once to clear the scratch." (school.next.clear),
 * as the game shows it after a scratch on the square the dragon belongs on. A lesson is a page that scrolls (it is not held
 * to one screen), so here: the line is whole, nothing is wider than the screen, and every button can be reached and tapped.
 */
async function schoolClear(page: Page, p: Posture): Promise<void> {
  await open(page, p, save(12));
  await page.getByText('Dragon School', { exact: true }).first().click();
  await page.getByRole('button', { name: /: (Start|Replay)$/ }).first().click();
  await expect(page.getByRole('gridcell').first()).toBeVisible();
  const lesson = LESSONS[0] as (typeof LESSONS)[number];
  await page.getByRole('gridcell').nth(lesson.solution[0] as number).click();
  await expect(page.locator('.lesson-coach .coach-text')).toHaveText(SCHOOL_CLEAR.text);
  await page.waitForTimeout(300);
  const trouble = await page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    const app = document.getElementById('app') as HTMLElement;
    if (Math.max(root.scrollWidth, app.scrollWidth) > window.innerWidth + 1) out.push(`wider than the screen (${Math.max(root.scrollWidth, app.scrollWidth)} > ${window.innerWidth})`);
    for (const el of document.querySelectorAll<HTMLElement>('.lesson-coach *, .lesson-actions *')) {
      const cs = getComputedStyle(el);
      if (el.textContent?.trim() && (cs.textOverflow === 'ellipsis' || el.scrollWidth > el.clientWidth + 1)) out.push(`words cut off: ${el.className}: ${el.textContent.trim().slice(0, 24)}`);
    }
    for (const b of document.querySelectorAll<HTMLElement>('.lesson-actions button')) {
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (r.left < 0 || r.right > window.innerWidth || r.top < 0 || r.bottom > window.innerHeight || !hit || !b.contains(hit)) out.push(`${b.textContent}: cannot be tapped`);
    }
    return out;
  });
  expect(trouble, 'school.next.clear').toEqual([]);
}

for (const p of [...POSTURES, ...PLAIN_POSTURES]) {
  test.describe(`longest sentences, ${p.plain ? '' : 'iPhone Duo, '}${p.name} (${p.w}x${p.h})`, () => {
    test('the longest hint sentence of every kind, with the longest dragon line, fits on a 9x9 board', ({ page }) => worstHints(page, p));
    test('the longest coach lines fit in Tutorial 1', ({ page }) => worstCoach(page, p));
    test('the Dragon School "clear the scratch" line fits', ({ page }) => schoolClear(page, p));
  });
}
