import { levelNameLower } from '../../core/numbering';
import { useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, Sheet, showToast } from '../../brand/ui';
import { lastErrors } from '../errors';
import { useGame } from '../context';
import { liveOn, setLiveOn } from '../live/liveSwitch';
import { startCampaign } from '../levelFlow';
import { openAnimReview } from '../review/reviewHash';

/** Level 1 to 9999 from what was typed, or null. */
export function parseLevel(text: string): number | null {
  const n = Math.floor(Number(text));
  return Number.isFinite(n) && n >= 1 && n <= 9999 ? n : null;
}

/** The recorded errors as text to copy: time, where, message, stack. */
export function errorsText(list: readonly { time: number; source: string; message: string; stack?: string }[]): string {
  return list.map((e) => `${new Date(e.time).toISOString()} [${e.source}] ${e.message}${e.stack ? '\n' + e.stack : ''}`).join('\n\n');
}

export interface TesterMenuProps {
  open: boolean;
  onClose: () => void;
  /** For tests: what "reload" does. */
  reload?: () => void;
}

/** Jump to level (a test play that is never saved), the Friends Live switch, and the last errors with Copy. */
export function TesterMenu({ open, onClose, reload = () => location.reload() }: TesterMenuProps) {
  const { store, nav } = useGame();
  const [level, setLevel] = useState('');
  const [live, setLive] = useState(liveOn());
  const errors = lastErrors();
  const jump = (): void => {
    const n = parseLevel(level);
    if (n === null) return showToast(t('tester.levelRange'));
    onClose();
    void startCampaign(store, n).then(() => nav.push('play'));
    if (n > store.save.value.unlocked) showToast(t('tester.testPlay', { name: levelNameLower(n) }));
  };
  const toggleLive = (): void => {
    const next = !live;
    setLiveOn(next);
    setLive(next);
    showToast(t('tester.saved'));
    setTimeout(reload, 500);
  };
  const copy = (): void => {
    const text = errorsText(errors);
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clip?.writeText) void clip.writeText(text).then(() => showToast(t('tester.copied')), () => showToast(text));
    else showToast(text);
  };
  return (
    <Sheet open={open} title={t('tester.menuTitle')} onClose={onClose}>
      <h3>{t('tester.jumpTitle')}</h3>
      <input class="field" inputMode="numeric" placeholder={t('tester.jumpField')} aria-label={t('tester.jumpField')} value={level} onInput={(e) => setLevel((e.currentTarget as HTMLInputElement).value)} />
      <Button variant="secondary" full onClick={jump}>
        {t('tester.jumpGo')}
      </Button>
      <Button variant="secondary" full onClick={() => openAnimReview(reload)}>{t('tester.animReview')}</Button>
      <h3>{t('tester.liveTitle')}</h3>
      <p class="note">{t('tester.liveNote')}</p>
      <Button variant="secondary" full onClick={toggleLive} aria-pressed={live}>
        {t(live ? 'tester.liveOn' : 'tester.liveOff')}
      </Button>
      <h3>{t('tester.errorsTitle')}</h3>
      {errors.length === 0 ? <p class="note">{t('tester.errorsNone')}</p> : <pre class="tester-errors">{errorsText(errors)}</pre>}
      <Button variant="secondary" full onClick={copy} disabled={errors.length === 0}>
        {t('tester.errorsCopy')}
      </Button>
    </Sheet>
  );
}
