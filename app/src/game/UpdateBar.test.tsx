import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { updateReady } from '../platform/swRegister';
import { UpdateBar } from './UpdateBar';

let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
  updateReady.value = false;
});

describe('Update ready bar', () => {
  it('is hidden until an update is waiting, then offers Reload', async () => {
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<UpdateBar />, host));
    expect(host.textContent).toBe('');
    await act(() => void (updateReady.value = true));
    expect(host.textContent).toContain('Update ready');
    expect(host.querySelector('button')?.textContent).toBe('Reload');
  });
});
