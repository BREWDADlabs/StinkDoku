import { t } from '../../brand/strings';
import { Button, Sheet } from '../../brand/ui';
import { VOICES } from '../../brand/voices';
import { UiArt } from '../art';
import { useEffect } from 'preact/hooks';
import { cueOutOfPuff } from '../rewardCues';

/** The palette slot (0-based) of the dragon in the loss picture. */
const LOSS_SLOT = 3;

export interface LostSheetProps {
  open: boolean;
  /** Campaign only, and only once per attempt. */
  canSecondWind: boolean;
  /** After two losses, never on levels 1-3. */
  canSkip: boolean;
  onSecondWind: () => void;
  onTryAgain: () => void;
  onSkip: () => void;
}

/** "Out of puff": Second wind, Try again, Skip. There is no way to close it without choosing. */
export function LostSheet({ open, canSecondWind, canSkip, onSecondWind, onTryAgain, onSkip }: LostSheetProps) {
  useEffect(() => void (open && cueOutOfPuff()), [open]);
  return (
    <Sheet open={open} title={t('lose.title')} onClose={() => undefined}>
      <UiArt name="loss" />
      {/* The picture is dragon 04, so the line is theirs: one dragon on the sheet, not two. */}
      <p>
        <strong>{VOICES[LOSS_SLOT]?.name}</strong> {VOICES[LOSS_SLOT]?.mistake}
      </p>
      <p>{t('lose.body')}</p>
      {canSecondWind && (
        <Button full onClick={onSecondWind}>
          {t('lose.secondWind')}
        </Button>
      )}
      <Button variant="primary" full onClick={onTryAgain}>
        {t('lose.tryAgain')}
      </Button>
      {canSkip && (
        <Button variant="text" full onClick={onSkip}>
          {t('lose.skip')}
        </Button>
      )}
      {canSkip && <p class="note">{t('lose.skipNote')}</p>}
    </Sheet>
  );
}

export interface RestartSheetProps {
  open: boolean;
  /** A Daily Race keeps its own rule: the board refills its puffs, but mistakes, hints and the race clock still count. */
  race?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asks before clearing a board the player has started. */
export function RestartSheet({ open, race = false, onConfirm, onCancel }: RestartSheetProps) {
  return (
    <Sheet open={open} title={t('game.restartTitle')} onClose={onCancel}>
      <p>{t(race ? 'game.restartBodyRace' : 'game.restartBody')}</p>
      <Button variant="primary" full onClick={onConfirm}>
        {t('game.restartYes')}
      </Button>
      <Button variant="text" full onClick={onCancel}>
        {t('game.cancel')}
      </Button>
    </Sheet>
  );
}
