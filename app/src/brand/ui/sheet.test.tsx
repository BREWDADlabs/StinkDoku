import { render } from 'preact';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { backDepth, handleBack } from './back';
import { Button } from './Button';
import { Sheet } from './Sheet';

let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
});

function Page({ startOpen = false }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div id="page">
      <main id="behind">
        <button id="opener" onClick={() => setOpen(true)}>
          Open
        </button>
      </main>
      <Sheet open={open} title="Settings" onClose={() => setOpen(false)}>
        <button id="first">First</button>
        <button id="last">Last</button>
      </Sheet>
    </div>
  );
}

async function mount(startOpen = false): Promise<void> {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<Page startOpen={startOpen} />, host));
}

const key = (target: Element, k: string, shift = false): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e;
};

describe('Sheet', () => {
  it('is a labeled modal dialog and renders nothing when closed', async () => {
    await mount();
    expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(() => (host.querySelector('#opener') as HTMLElement).click());
    const dialog = host.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const title = host.querySelector(`#${dialog.getAttribute('aria-labelledby')}`);
    expect(title?.textContent).toBe('Settings');
  });

  it('moves focus in, makes the page behind inert, and gives both back on close', async () => {
    await mount();
    const opener = host.querySelector('#opener') as HTMLElement;
    opener.focus();
    await act(() => opener.click());
    expect(document.activeElement?.id).toBe('first');
    expect(host.querySelector('#behind')?.hasAttribute('inert')).toBe(true);
    await act(() => {
      key(host.querySelector('[role=dialog]') as Element, 'Escape');
    });
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(host.querySelector('#behind')?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement?.id).toBe('opener');
  });

  it('Esc closes it', async () => {
    await mount(true);
    await act(() => {
      key(host.querySelector('[role=dialog]') as Element, 'Escape');
    });
    expect(host.querySelector('[role=dialog]')).toBeNull();
  });

  it('Android back closes it, and the back handler is removed afterwards', async () => {
    await mount(true);
    expect(backDepth()).toBe(1);
    await act(() => {
      expect(handleBack()).toBe(true);
    });
    expect(host.querySelector('[role=dialog]')).toBeNull();
    expect(backDepth()).toBe(0);
    expect(handleBack()).toBe(false);
  });

  it('tapping the backdrop closes it, tapping inside does not', async () => {
    await mount(true);
    await act(() => (host.querySelector('#first') as HTMLElement).click());
    expect(host.querySelector('[role=dialog]')).not.toBeNull();
    await act(() => (host.querySelector('.sheet-backdrop') as HTMLElement).click());
    expect(host.querySelector('[role=dialog]')).toBeNull();
  });

});

describe('Sheet keyboard', () => {
  it('traps Tab: from the last control it wraps to the first, and Shift+Tab goes the other way', async () => {
    await mount(true);
    const dialog = host.querySelector('[role=dialog]') as HTMLElement;
    (host.querySelector('#last') as HTMLElement).focus();
    const forward = key(dialog, 'Tab');
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('first');
    const back = key(dialog, 'Tab', true);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('last');
  });

  it('works with a Button inside', async () => {
    host = document.createElement('div');
    document.body.append(host);
    let closed = false;
    await act(() =>
      render(
        <Sheet open title="T" onClose={() => (closed = true)}>
          <Button onClick={() => (closed = true)}>Close me</Button>
        </Sheet>,
        host,
      ),
    );
    await act(() => (host.querySelector('button') as HTMLElement).click());
    expect(closed).toBe(true);
  });
});
