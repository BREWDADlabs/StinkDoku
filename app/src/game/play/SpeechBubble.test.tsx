import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { SpeechBubble } from './SpeechBubble';

let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

describe('the speech bubble says what kind of line it is', () => {
  it('carries the kind, so a mistake line can sit under the board instead of over its cells', async () => {
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<SpeechBubble voice={{ id: 1, slot: 0, text: 'Oops.', kind: 'mistake' }} />, host));
    expect(host.querySelector('.speech')?.getAttribute('data-kind')).toBe('mistake');
  });
});
