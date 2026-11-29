import { describe, expect, it } from 'vitest';
import { isPresetNickname, publicNickname } from '../../src/worker/nickname.js';

describe('publicNickname (what strangers see)', () => {
  it('keeps a preset name as it is', () => {
    expect(publicNickname('p1', 'Puffy Snortwing 42')).toBe('Puffy Snortwing 42');
  });
  it('replaces a typed name with a preset-style name fixed for that player', () => {
    const a = publicNickname('player-abc', 'Rocket');
    expect(a).not.toBe('Rocket');
    expect(isPresetNickname(a)).toBe(true);
    expect(publicNickname('player-abc', 'Someone else')).toBe(a);
    expect(publicNickname('player-xyz', 'Rocket')).not.toBe(a);
  });
});
