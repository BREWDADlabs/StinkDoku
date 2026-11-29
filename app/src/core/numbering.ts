// How campaign levels are numbered on screen. The stored level number never changes: saves, the server and the
// board generated for each number all depend on it. Only the name shown does. Stored levels 1 to 10 are the
// tutorial ("Tutorial 1" to "Tutorial 10"), which a player may skip; stored level 11 is shown as "Level 1",
// 12 as "Level 2", and so on. Use these helpers wherever a level number reaches the screen.
export const TUTORIAL_LEVELS = 10;
/** The stored number of the level shown as "Level 1". */
export const FIRST_LEVEL = TUTORIAL_LEVELS + 1;

/** True for the stored levels that make up the tutorial. (levels.ts isTutorialLevel is narrower: the three coached boards.) */
export const inTutorial = (level: number): boolean => level >= 1 && level <= TUTORIAL_LEVELS;

/** The number shown for a stored level: 1 to 10 inside the tutorial, then 1 again from stored level 11. */
export const shownNumber = (level: number): number => (level <= TUTORIAL_LEVELS ? Math.max(1, level) : level - TUTORIAL_LEVELS);

/** "Tutorial 3" or "Level 5". */
export const levelName = (level: number): string => `${inTutorial(level) ? 'Tutorial' : 'Level'} ${shownNumber(level)}`;

/** "tutorial 3" or "level 5", for the middle of a sentence ("Play level 5"). */
export const levelNameLower = (level: number): string => levelName(level).toLowerCase();
