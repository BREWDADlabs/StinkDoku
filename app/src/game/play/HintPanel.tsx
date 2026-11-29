import { t } from '../../brand/strings';
import { Dragon } from '../../brand/Dragon';
import { Button } from '../../brand/ui';
import { VOICES } from '../../brand/voices';
import type { Hint } from '../../core/hints';
import { hintText } from './hintText';

export interface HintPanelProps {
  hint: Hint;
  onMark: () => void;
  onDismiss: () => void;
  /** The dragon (palette slot) whose area the hint points at; it says a line above the hint. */
  speaker?: number;
}

/** True when "Mark it for me" has something to do: scratch the crossed-out squares, or clear a bad scratch. A placement hint has nothing to mark. */
export function canMarkHint(hint: Hint): boolean {
  return hint.kind === 'fixMark' || (!hint.placement && hint.cells.length > 0);
}

/** The hint sentence under the board, with Mark it for me and Got it. A hint never places a dragon. */
export function HintPanel({ hint, onMark, onDismiss, speaker }: HintPanelProps) {
  const v = speaker === undefined ? undefined : VOICES[speaker];
  const text = hintText(hint);
  return (
    <section class="hint-panel" aria-label={t('game.hint')}>
      {v && speaker !== undefined && (
        <p class="hint-voice">
          <Dragon slot={speaker} size="2rem" state="clip:think" />
          <span>
            <strong>{v.name}</strong> <span class="hint-voice-line">{v.hint}</span>
          </span>
        </p>
      )}
      <p class="hint-text" role="status" aria-live="polite">
        {text}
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
