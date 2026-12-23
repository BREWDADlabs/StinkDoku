import { useLayoutEffect, useRef } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Dragon } from '../../brand/Dragon';
import { Button } from '../../brand/ui';
import { lineFor } from '../../brand/voiceLines';
import { VOICES } from '../../brand/voices';
import type { Hint } from '../../core/hints';
import { hintText, hintWhere } from './hintText';

export interface HintPanelProps {
  hint: Hint;
  onMark: () => void;
  onDismiss: () => void;
  /** The dragon (palette slot) whose area the hint points at; it says a line above the hint. */
  speaker?: number;
  /** Which hint of this board it is (from 0), so the dragon's line changes from one to the next. */
  nth?: number;
  /** The board's size, so a screen reader is told which squares the hint points at. */
  size?: number;
}

/** True when "Mark it for me" has something to do: scratch the crossed-out squares, or clear a bad scratch. A placement hint has nothing to mark. */
export function canMarkHint(hint: Hint): boolean {
  return hint.kind === 'fixMark' || (!hint.placement && hint.cells.length > 0);
}

/** The hint sentence under the board, with Mark it for me and Got it. A hint never places a dragon. */
export function HintPanel({ hint, onMark, onDismiss, speaker, nth = 0, size }: HintPanelProps) {
  const v = speaker === undefined ? undefined : VOICES[speaker];
  const text = hintText(hint);
  const ref = useRef<HTMLElement>(null);
  const more = useRef<HTMLParagraphElement>(null);
  // A sentence that scrolls inside the panel fades at its bottom while there is more of it, so a half line is not taken for the end.
  const markMore = (): void => {
    const el = more.current;
    if (!el) return;
    // Cut the box to a whole number of lines, so the last line shown is whole and the fade shows there is more.
    el.style.maxHeight = '';
    if (el.scrollHeight > el.clientHeight + 1) {
      const line = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.3 || 20;
      const whole = Math.max(1, Math.floor(el.clientHeight / line)) * line;
      if (whole < el.clientHeight) el.style.maxHeight = `${whole}px`;
    }
    el.toggleAttribute('data-more', el.scrollHeight - el.scrollTop > el.clientHeight + 1);
  };
  useLayoutEffect(() => fitUnderBoard(ref.current), [text]);
  useLayoutEffect(() => {
    markMore();
    const screen = ref.current?.closest('.screen-play');
    if (!screen || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(markMore); // the room changes with the screen (the screen's own size is not changed by the cut)
    watch.observe(screen);
    return () => watch.disconnect();
  }, [text]);
  return (
    <section class="hint-panel" aria-label={t('game.hint')} ref={ref}>
      {v && speaker !== undefined && (
        <p class="hint-voice">
          <Dragon slot={speaker} size="2rem" state="clip:think" />
          <span>
            <strong>{v.name}</strong> <span class="hint-voice-line">{lineFor(speaker, 'hint', nth)}</span>
          </span>
        </p>
      )}
      <p class="hint-text" role="status" aria-live="polite" ref={more} onScroll={markMore}>
        {text}
        {size !== undefined && <span class="sr-only"> {hintWhere(hint, size)}</span>}
      </p>
      <div class="hint-actions">
        {canMarkHint(hint) && (
          <Button variant="primary" onClick={onMark}>
            {t('hint.markIt')}
          </Button>
        )}
        <Button variant="text" onClick={onDismiss}>
          {t('hint.gotIt')}
        </Button>
      </div>
    </section>
  );
}

/**
 * Large Text on a short phone: when the room between the board and the tools is too short for one line of the hint and
 * its buttons (a small Android phone with its bars, the Duo cover with no margins), the hint lies over the tools instead,
 * as it does at the normal text size (play.css, `data-hint-over`). Its buttons are then always whole and only the
 * sentence scrolls; the tools come back when the hint closes. Measured again when the screen changes size.
 */
function fitUnderBoard(panel: HTMLElement | null): (() => void) | undefined {
  const screen = panel?.closest<HTMLElement>('.screen-play');
  const under = panel?.parentElement;
  if (!panel || !screen || !under || typeof ResizeObserver === 'undefined') return undefined;
  const fit = (): void => {
    screen.removeAttribute('data-hint-over');
    screen.style.removeProperty('--hint-room');
    panel.querySelector<HTMLElement>('.hint-text')?.style.removeProperty('max-height'); // measured whole, before it is cut to whole lines
    const actions = panel.querySelector('.hint-actions');
    const box = panel.getBoundingClientRect();
    const cut = panel.scrollHeight > panel.clientHeight + 1 || (actions !== null && actions.getBoundingClientRect().bottom > box.bottom + 0.5);
    if (!cut) return;
    screen.setAttribute('data-hint-over', '');
    // From just under the board (a few px clear of its frame) down to where the panel now ends.
    const room = panel.getBoundingClientRect().bottom - under.getBoundingClientRect().top - 4;
    screen.style.setProperty('--hint-room', `${Math.max(0, Math.floor(room))}px`);
  };
  fit();
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  });
  observer.observe(screen);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    screen.removeAttribute('data-hint-over');
    screen.style.removeProperty('--hint-room');
  };
}
