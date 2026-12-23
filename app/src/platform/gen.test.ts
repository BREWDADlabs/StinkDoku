import { describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../core/levels';
import { createPuzzleSource, type WorkerLike } from './gen';
import { handleGenRequest, type GenRequest, type GenResponse } from './gen.worker';

/** A worker that runs the real generator code, answering on a later tick like a thread would. */
function fakeWorker(opts: { fail?: 'error' | 'bad' } = {}) {
  const sent: GenRequest[] = [];
  const w: WorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage(req) {
      sent.push(req);
      setTimeout(() => {
        if (opts.fail === 'error') return w.onerror?.(new Error('worker crashed'));
        const res: GenResponse = opts.fail === 'bad' ? { id: req.id, error: 'nope' } : handleGenRequest(req);
        w.onmessage?.({ data: res });
      }, 0);
    },
    terminate() {
      w.terminated = true;
    },
  };
  return { w, sent };
}

describe('the worker side', () => {
  it('answers with the same board as levelPuzzle, and the attempt used', () => {
    for (const level of [1, 4, 60, 170, 250, 300]) {
      const res = handleGenRequest({ id: level, level });
      expect(res.puzzle, `level ${level}`).toEqual(levelPuzzle(level));
      expect(res.attempt).toBeTypeOf('number');
      expect(res.id).toBe(level);
    }
  });

  it('uses a known attempt and skips the search', () => {
    const searched = handleGenRequest({ id: 1, level: 1200 });
    const again = handleGenRequest({ id: 2, level: 1200, attempt: searched.attempt });
    expect(again.puzzle).toEqual(searched.puzzle);
  });
});

describe('the puzzle source with a worker', () => {
  it('gets a board from the worker, equal to the one made on this thread', async () => {
    const { w, sent } = fakeWorker();
    const source = createPuzzleSource({ makeWorker: () => w });
    expect(source.threaded).toBe(true);
    expect(source.puzzleNow(40)).toBeNull();
    const p = await source.puzzle(40);
    expect(p).toEqual(levelPuzzle(40));
    expect(sent).toHaveLength(1);
    expect(source.puzzleNow(40)).toBe(p);
  });

  it('prepare makes the next level ready in the background; asking for it costs no second request', async () => {
    const { w, sent } = fakeWorker();
    const source = createPuzzleSource({ makeWorker: () => w });
    source.prepare(41);
    source.prepare(41);
    expect(sent).toHaveLength(1);
    const p = await source.puzzle(41);
    expect(p).toEqual(levelPuzzle(41));
    expect(sent).toHaveLength(1);
  });

  it('two requests for one level share one answer; several levels at once each get their own', async () => {
    const { w, sent } = fakeWorker();
    const source = createPuzzleSource({ makeWorker: () => w });
    const [a, b, c] = await Promise.all([source.puzzle(50), source.puzzle(50), source.puzzle(51)]);
    expect(a).toBe(b);
    expect(c).toEqual(levelPuzzle(51));
    expect(sent.map((s) => s.level).sort()).toEqual([50, 51]);
  });

  it('reports the attempt it used, and sends a known attempt to the worker', async () => {
    const { w, sent } = fakeWorker();
    const onAttempt = vi.fn();
    const source = createPuzzleSource({ makeWorker: () => w, onAttempt, knownAttempt: (l) => (l === 1300 ? 4 : undefined) });
    await source.puzzle(1300);
    expect(sent[0]).toMatchObject({ level: 1300, attempt: 4 });
    expect(onAttempt).toHaveBeenCalledWith(1300, 4);
  });

  it('keeps only the last few boards', async () => {
    const { w } = fakeWorker();
    const source = createPuzzleSource({ makeWorker: () => w });
    for (const level of [10, 11, 12, 13, 14, 15]) await source.puzzle(level);
    expect(source.puzzleNow(10)).toBeNull();
    expect(source.puzzleNow(15)).not.toBeNull();
  });
});

describe('falling back to the same thread', () => {
  it('without Workers it makes the board at once', async () => {
    const source = createPuzzleSource({ makeWorker: () => null });
    expect(source.threaded).toBe(false);
    expect(source.puzzleNow(60)).toEqual(levelPuzzle(60));
    expect(await source.puzzle(61)).toEqual(levelPuzzle(61));
  });

  it('a worker that crashes is dropped and the waiting request still gets its board', async () => {
    const { w } = fakeWorker({ fail: 'error' });
    const source = createPuzzleSource({ makeWorker: () => w });
    expect(await source.puzzle(70)).toEqual(levelPuzzle(70));
    expect(w.terminated).toBe(true);
    expect(source.threaded).toBe(false);
    expect(source.puzzleNow(71)).toEqual(levelPuzzle(71));
  });

  it('an error answer from the worker falls back for that level', async () => {
    const { w } = fakeWorker({ fail: 'bad' });
    const source = createPuzzleSource({ makeWorker: () => w });
    expect(await source.puzzle(80)).toEqual(levelPuzzle(80));
  });

  it('dispose terminates the worker', () => {
    const { w } = fakeWorker();
    createPuzzleSource({ makeWorker: () => w }).dispose();
    expect(w.terminated).toBe(true);
  });
});

describe('a worker that never answers', () => {
  it('falls back to this thread after a few seconds instead of waiting forever', async () => {
    vi.useFakeTimers();
    try {
      const stuck: WorkerLike & { terminated: boolean } = {
        terminated: false,
        onmessage: null,
        onerror: null,
        postMessage() {},
        terminate() {
          stuck.terminated = true;
        },
      };
      const source = createPuzzleSource({ makeWorker: () => stuck });
      const asked = source.puzzle(40);
      await vi.advanceTimersByTimeAsync(6000);
      expect(await asked).toEqual(levelPuzzle(40));
      expect(stuck.terminated).toBe(true);
      expect(source.threaded).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
