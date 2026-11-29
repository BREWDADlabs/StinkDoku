// The longest sentences the game can put on screen, for the layout specs (duo-hints.spec.ts). They were found by walking
// the hints over every tier of levels (5x5 to 9x9), many Daily and Race dates, the Dragon School boards and random boards,
// from empty, half solved, heavily scratched and wrongly scratched states, and by building every sentence a hint key can
// make (every line that can run dry: rows and columns 1 to 9 and each colored area, and 1 to 4 numbered dragons).
// hintWorst.test.ts fails when a string below stops being what the game says or a longer one appears, so this list is
// never out of date: when it fails, run the walk again and replace the strings.

/** The widest and the longest sentence of each hint key (the same string when one is both). */
export const HINT_WORST: readonly { key: string; text: string }[] = [
  { key: 'hint.chain', text: 'Imagine a dragon here. Soon a row, column or color has nowhere to go, so this square is out.' }, // 92 characters, 685 px on one line at 16 px bold
  { key: 'hint.chain.1', text: 'A dragon here would force a dragon at 1. Then the lavender area has no place left, so this square is out.' }, // 105 characters, 771 px on one line at 16 px bold
  { key: 'hint.chain.2', text: 'A dragon here would force dragons at 1 and 2. Then the lavender area has no place left, so this square is out.' }, // 110 characters, 812 px on one line at 16 px bold
  { key: 'hint.chain.many', text: 'A dragon here would force dragons at 1 to 4 first. Then the lavender area has no place left, so this square is out.' }, // 115 characters, 834 px on one line at 16 px bold
  { key: 'hint.chain.quiet.0', text: 'Imagine a dragon here and play on with the easy moves. Soon the lavender area runs out of places, so this square is out.' }, // 120 characters, 893 px on one line at 16 px bold
  { key: 'hint.chain.quiet.1', text: 'A dragon here leads to a dragon at 1. Play on and the lavender area runs out of places, so this square is out.' }, // 110 characters, 802 px on one line at 16 px bold
  { key: 'hint.chain.quiet.2', text: 'A dragon here leads to dragons at 1 and 2. Play on and the lavender area runs out of places, so this square is out.' }, // 115 characters, 842 px on one line at 16 px bold
  { key: 'hint.chain.quiet.many', text: 'A dragon here leads to dragons at 1 to 4 first. Play on and the lavender area runs out of places, so this square is out.' }, // 120 characters, 865 px on one line at 16 px bold
  { key: 'hint.fallback', text: 'No dragon can go here.' }, // 22 characters, 173 px on one line at 16 px bold
  { key: 'hint.fixMark', text: 'This scratch is hiding a good spot. Clear it.' }, // 45 characters, 316 px on one line at 16 px bold
  { key: 'hint.line.col.colors', text: 'This color only fits in this column, so the rest of the column is out.' }, // 70 characters, 489 px on one line at 16 px bold
  { key: 'hint.line.col.lines', text: 'This column’s open squares are all one color, so that color’s dragon goes in this column. The rest of the color is out.' }, // 119 characters, 857 px on one line at 16 px bold
  { key: 'hint.line.row.colors', text: 'This color only fits in this row, so the rest of the row is out.' }, // 64 characters, 438 px on one line at 16 px bold
  { key: 'hint.line.row.lines', text: 'This row’s open squares are all one color, so that color’s dragon goes in this row. The rest of the color is out.' }, // 113 characters, 806 px on one line at 16 px bold
  { key: 'hint.reach', text: 'A dragon here would leave another color with nowhere to go.' }, // 59 characters, 458 px on one line at 16 px bold
  { key: 'hint.reach.why', text: 'A dragon here would leave the lavender area with no place left. So this square is out.' }, // 86 characters, 633 px on one line at 16 px bold
  { key: 'hint.set', text: 'These colors need exactly these rows, so nothing else fits in them.' }, // 67 characters, 493 px on one line at 16 px bold
  { key: 'hint.set.col.colors', text: 'These 2 colors only fit in these 2 columns. They fill those columns, so nothing else fits in them.' }, // 98 characters, 704 px on one line at 16 px bold
  { key: 'hint.set.col.lines', text: 'These 2 columns only have open squares in these 2 colors. They use up those colors, so the rest of each color is out.' }, // 117 characters, 860 px on one line at 16 px bold
  { key: 'hint.set.row.colors', text: 'These 2 colors only fit in these 2 rows. They fill those rows, so nothing else fits in them.' }, // 92 characters, 653 px on one line at 16 px bold
  { key: 'hint.set.row.lines', text: 'These 2 rows only have open squares in these 2 colors. They use up those colors, so the rest of each color is out.' }, // 114 characters, 835 px on one line at 16 px bold
  { key: 'hint.single', text: 'Only one square is left for this one.' }, // 37 characters, 260 px on one line at 16 px bold
  { key: 'hint.single.area', text: 'This color has one open square left.' }, // 36 characters, 265 px on one line at 16 px bold
  { key: 'hint.single.col', text: 'This column has one open square left.' }, // 37 characters, 282 px on one line at 16 px bold
  { key: 'hint.single.row', text: 'This row has one open square left.' }, // 34 characters, 257 px on one line at 16 px bold
];

/** The dragon's opening line above a hint: the longest name (a tie by length) and the longest line (a tie by length). */
export const VOICE_WORST = { name: 'Theodore', line: 'A hint? Okay, then I’ll beat my best.' };

/** Coach and Dragon School lines: the longest few of Tutorials 1 to 3 and the tips of Tutorials 4 to 10, and the two "clear the scratch" lines. */
export const COACH_WORST: readonly { key: string; text: string }[] = [
  { key: 'coach.tip7', text: 'Not sure? Imagine putting a dragon on a square. If that leaves a row or a color with nowhere to go, scratch it out.' },
  { key: 'coach.tip4', text: 'Look for a row, a column or a color with only one open square left. That’s where the dragon goes.' },
  { key: 'coach.tip6', text: 'If a color only fits in one row, that row belongs to its dragon. Scratch out the rest of the row.' },
  { key: 'coach.touch', text: 'Dragons can’t touch, not even at the corners. Tap once to scratch out a square that can’t work.' },
  { key: 'coach.rows', text: 'Every row and every column gets one dragon. Double-tap the outlined square.' },
  { key: 'coach.clear', text: 'A dragon belongs on this scratched square. Tap it once to clear the scratch.' },
];
export const SCHOOL_CLEAR = { key: 'school.next.clear', text: 'A dragon belongs on the outlined square. Tap it once to clear the scratch.' };
