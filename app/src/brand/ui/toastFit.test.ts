import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { t } from '../strings';

const css = (p: string): string => readFileSync(resolve(process.cwd(), p), 'utf8');

// Seen on the foldable's closed screen at Large text: a four-line toast hid the board's last rows and a sheet's buttons,
// and "Resume" broke in the middle of the word in the tool row.
describe('toasts and tool names fit the narrow screen at Large text', () => {
  it('the device-full message is short enough for two lines on the closed foldable', () => {
    expect(t('msg.deviceFull').length).toBeLessThanOrEqual(55);
  });

  it('while a dialog is open the toast rides at the top, clear of its buttons', () => {
    expect(css('app/src/brand/ui/ui.css')).toMatch(/body:not\(:has\(\.results\)\):has\(\[role='dialog'\]\) \.toast-host \{[^}]*bottom: auto/);
  });

  it('Large text keeps the five tool names at the Normal size, above 360 px only (the small-phone size must still win below)', () => {
    const play = css('app/src/game/play/play.css');
    expect(play).toMatch(/@media \(min-width: 360\.02px\) \{ \[data-text='large'\] \.tool \.label \{ font-size: min\(var\(--fs-sm\), 0\.875rem\)/);
    expect(play).not.toMatch(/^\[data-text='large'\] \.tool \.label/m);
  });

  it('beside the board the toast sits bottom right, as wide as the narrowest side panel, clear of the board', () => {
    expect(css('app/src/game/play/play.css')).toMatch(/min-aspect-ratio: 9 \/ 10\) \{\s*body:has\(\[data-screen='play'\]\):not\(:has\(\.results\)\) \.toast-host \{[^}]*left: auto;[^}]*width: 14rem/);
  });
});
