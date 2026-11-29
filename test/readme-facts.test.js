// The README and CONTRIBUTING state facts a reader will rely on; these keep them in step with the code.
import { describe, expect, it } from 'vitest';
import readme from '../README.md?raw';
import contributing from '../CONTRIBUTING.md?raw';
import { CAMPAIGN2_LAST } from '../app/src/core/campaignTable2';
import { TUTORIAL_LEVELS } from '../app/src/core/numbering';

describe('README and CONTRIBUTING', () => {
  it('give the real number of graded levels after the tutorial', () => {
    const graded = (CAMPAIGN2_LAST - TUTORIAL_LEVELS).toLocaleString('en-US');
    expect(readme).toContain(`${graded} graded levels`);
    expect(readme).not.toMatch(/\b250 graded levels/);
  });

  it('say nicknames are assigned, not typed or filtered', () => {
    for (const text of [readme, contributing]) {
      expect(text).toMatch(/assigned dragon name/);
      expect(text).not.toMatch(/filtered nickname|nicknames stay filtered/);
    }
  });
});
