import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from '../brand/ui';
import { cueBadge, cueFlames, cueGo, cueOutOfPuff, useCueSheets } from './rewardCues';
import { setGameAudio } from './services';
import * as haptics from '../brand/haptics';

// The sounds that had recipes and were never called (flame, open, close, tick, go), and a buzz for the rewards. Both
// switches are honored where they always are: play() is silent with sounds off, haptic() does nothing with haptics off.
const play = vi.fn(() => true);
let buzz: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  play.mockClear();
  setGameAudio({ play } as never);
  buzz = vi.spyOn(haptics, 'haptic').mockResolvedValue(undefined as never);
});
afterEach(() => {
  setGameAudio(null);
  buzz.mockRestore();
  vi.useRealTimers();
});

describe('reward cues', () => {
  it('one rising flame sound and buzz per flame, one after another', () => {
    cueFlames(3, false);
    vi.advanceTimersByTime(2000);
    expect(play.mock.calls).toEqual([['flame', 0], ['flame', 1], ['flame', 2]]);
    expect(buzz).toHaveBeenCalledTimes(3);
  });
  it('reduced motion: a single flame sound', () => {
    cueFlames(3, true);
    vi.advanceTimersByTime(2000);
    expect(play.mock.calls).toEqual([['flame', 2]]);
    expect(buzz).toHaveBeenCalledTimes(1);
  });
  it('a sheet closed before the flames finish takes the rest with it', () => {
    const stop = cueFlames(3, false);
    vi.advanceTimersByTime(10);
    stop();
    vi.advanceTimersByTime(2000);
    expect(play.mock.calls).toEqual([['flame', 0]]);
  });
  it('go sounds and buzzes; a badge and running out of puff buzz', () => {
    cueGo();
    cueBadge();
    cueOutOfPuff();
    expect(play.mock.calls).toEqual([['go']]);
    expect(buzz.mock.calls.map((c: unknown[]) => c[0])).toEqual(['medium', 'success', 'warning']);
  });
  it('every sheet has a soft open and close', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const Screen = ({ open }: { open: boolean }) => {
      useCueSheets();
      return <Sheet open={open} title="t" onClose={() => undefined}><p>x</p></Sheet>;
    };
    await act(() => render(<Screen open={false} />, host));
    expect(play).not.toHaveBeenCalled();
    await act(() => render(<Screen open />, host));
    await act(() => render(<Screen open={false} />, host));
    expect(play.mock.calls).toEqual([['open'], ['close']]);
    render(null, host);
    host.remove();
  });
});
