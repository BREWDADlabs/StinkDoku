import { describe, expect, it } from 'vitest';
import { LOCKED_VIEWPORT, lockZoom } from './nativeZoom';

describe('the phone apps never zoom the page', () => {
  it('fixes the scale of an existing viewport tag at 1', () => {
    document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
    lockZoom(document);
    const content = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
    expect(content).toBe(LOCKED_VIEWPORT);
    expect(content).toContain('maximum-scale=1');
    expect(content).toContain('user-scalable=no');
    expect(content).toContain('viewport-fit=cover');
    expect(document.querySelectorAll('meta[name="viewport"]')).toHaveLength(1);
  });

  it('adds the tag when the page has none', () => {
    document.head.innerHTML = '';
    lockZoom(document);
    expect(document.querySelector('meta[name="viewport"]')?.getAttribute('content')).toBe(LOCKED_VIEWPORT);
  });
});
