import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { SpeechBubble } from './SpeechBubble';

describe('SpeechBubble', () => {
  it('shows the dragon name and line, and nothing when nobody speaks', () => {
    const host = document.createElement('div');
    render(<SpeechBubble voice={{ id: 1, slot: 0, text: 'Okay, new plan.' }} />, host);
    expect(host.textContent).toContain('Edwin');
    expect(host.textContent).toContain('Okay, new plan.');
    render(<SpeechBubble voice={null} />, host);
    expect(host.textContent).toBe('');
  });
});
