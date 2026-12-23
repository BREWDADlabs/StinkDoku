import { afterEach, describe, expect, it } from 'vitest';
import { inertOutside } from './focus';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('inertOutside', () => {
  it('shuts the page behind a sheet but leaves the toast area, a live region, reachable', () => {
    document.body.innerHTML =
      '<div id="app"><main id="screen"><button id="behind">Behind</button><div id="sheet"><button>In</button></div></main><div class="toast-host" role="status"></div><nav id="bar"></nav></div>';
    const undo = inertOutside(document.getElementById('sheet') as HTMLElement);
    expect(document.getElementById('behind')?.hasAttribute('inert')).toBe(true);
    expect(document.getElementById('bar')?.hasAttribute('inert')).toBe(true);
    expect(document.querySelector('.toast-host')?.hasAttribute('inert')).toBe(false);
    undo();
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });
});
