// The Worker's main module may export only its handler and the Durable Object classes: the Workers runtime refuses
// to start when the entry module exports anything else (a plain constant made a local server fail to start).
import { describe, expect, it } from 'vitest';
import * as entry from '../../src/worker/index.js';

describe('the Worker entry module', () => {
  it('exports only the default handler and classes', () => {
    for (const [name, value] of Object.entries(entry)) {
      if (name === 'default') continue;
      expect(typeof value, `export ${name}`).toBe('function');
    }
  });
});
