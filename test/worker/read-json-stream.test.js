// C4.2: readJson stops reading a body as soon as the byte limit is passed; small chunked bodies still parse.
import { describe, it, expect } from 'vitest';
import { readJson } from '../../src/worker/util.js';

const enc = new TextEncoder();
function chunked(chunks, counter) {
  let i = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (counter) counter.pulled += 1;
      if (i >= chunks.length) { controller.close(); return; }
      controller.enqueue(chunks[i++]);
    },
  });
  return new Request('https://example.com/x', { method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'application/json' } });
}

describe('C4.2 readJson', () => {
  it('a small chunked body (no Content-Length) still parses', async () => {
    const req = chunked([enc.encode('{"a":'), enc.encode('1,"b"'), enc.encode(':"x"}')]);
    expect((await readJson(req)).body).toEqual({ a: 1, b: 'x' });
  });
  it('a multi-byte character split across chunks parses', async () => {
    const bytes = enc.encode('{"n":"é"}');
    const req = chunked([bytes.slice(0, 7), bytes.slice(7)]);
    expect((await readJson(req)).body).toEqual({ n: 'é' });
  });
  it('an over-limit chunked body is a 413 and reading stops near the limit', async () => {
    const counter = { pulled: 0 };
    const chunks = Array.from({ length: 5000 }, () => new Uint8Array(1024).fill(97)); // 5 MB on offer
    const result = await readJson(chunked(chunks, counter), 8192);
    expect(result.error.status).toBe(413);
    expect(counter.pulled).toBeLessThan(40); // the stream is not drained: a few chunks past the 8 chunks of the limit
  });
  it('the declared length still short-circuits, and the default limit is unchanged', async () => {
    const req = new Request('https://example.com/x', { method: 'POST', body: 'x'.repeat(9000), headers: { 'Content-Length': '9000' } });
    expect((await readJson(req)).error.status).toBe(413);
    const ok = new Request('https://example.com/x', { method: 'POST', body: JSON.stringify({ k: 'y'.repeat(8000) }) });
    expect((await readJson(ok)).body.k).toHaveLength(8000);
  });
  it('an empty body is {} and bad JSON is a 400', async () => {
    expect((await readJson(new Request('https://example.com/x', { method: 'POST' }))).body).toEqual({});
    expect((await readJson(new Request('https://example.com/x', { method: 'POST', body: '{' }))).error.status).toBe(400);
  });
  it('a custom limit is by bytes: 3-byte characters count three each', async () => {
    const body = JSON.stringify({ t: '\u20ac'.repeat(100) }); // 300 bytes of payload
    expect((await readJson(new Request('https://example.com/x', { method: 'POST', body }), 200)).error.status).toBe(413);
  });
});
