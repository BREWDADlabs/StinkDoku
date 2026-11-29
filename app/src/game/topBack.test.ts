import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Back at the top of every sub screen', () => {
  it.each(['Settings', 'Scrapbook', 'Stats', 'Levels', 'Friends', 'School', 'Daily', 'H2h', 'Family'])('%s starts with the top Back button', (name) => {
    const source = read(`app/src/game/screens/${name}.tsx`);
    expect(source).toMatch(/<main [^>]*>\s*<TopBack \/>/);
  });

  it('the bar is pinned to the top of the page', () => {
    expect(read('app/src/brand/ui/ui.css')).toMatch(/\.top-back \{[^}]*position: sticky;[^}]*top: 0/);
  });
});

describe('the glowing square on a blocked square', () => {
  it('the glow ring does not inherit the blocked dot position (it would sit in the corner of the cell)', () => {
    const css = read('app/src/game/board/board.css');
    const hinted = css.match(/\.tile\.hinted::after \{([^}]*)\}/)?.[1] ?? '';
    expect(hinted).toContain('transform: none');
    expect(hinted).toContain('left: 11%');
    expect(hinted).toContain('top: 11%');
    expect(hinted).toContain('width: auto');
  });
});

describe('a coach square that is to be scratched out', () => {
  it('is drawn differently from a square for a dragon (double-tapping it by mistake costs a puff)', () => {
    expect(read('app/src/game/board/board.css')).toMatch(/\.tile\.hinted\.hint-scratch::after \{[^}]*dashed[^}]*#e0262b[^}]*data:image\/svg\+xml/);
    expect(read('app/src/game/screens/Play.tsx')).toContain("coach?.kind === 'scratch'");
    expect(read('app/src/game/board/Board.tsx')).toContain("'hint-scratch'");
  });
});

describe('the match header', () => {
  it('says Head to head, not the name of the level that was open before the match', () => {
    const source = read('app/src/game/screens/Play.tsx');
    expect(source).toMatch(/mode === 'h2h'\) return t\('game\.h2hLabel'\)/);
  });
});
