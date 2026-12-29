import { t } from '../brand/strings';
import { useGame } from './context';

/** A Back button pinned to the top of a sub screen, so leaving never needs a scroll to the bottom. */
export function TopBack() {
  const { nav } = useGame();
  return (
    <div class="top-back">
      <span class="top-back-ground" aria-hidden="true" />
      <button type="button" class="btn btn-text top-back-btn" onClick={() => nav.back()}>
        <span aria-hidden="true">←</span> {t('nav.back')}
      </button>
    </div>
  );
}
