import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Button, Flames } from '../../brand/ui';
import { flameCount } from '../../core/rating';
import { inTutorial, levelName, shownNumber } from '../../core/numbering';
import { TIERS, TUTORIAL_TIER, flamesSummary, lockedLine, mapTiers, previewLine, tierLevels, tierProgress, tierSubline, type Tier } from '../../core/tiers';
import { useGame } from '../context';
import { skipTutorialAndPlay, startCampaign } from '../levelFlow';
import type { GameStore } from '../store/types';
import { TopBack } from '../TopBack';

function LevelTile({ level, store, onPlay }: { level: number; store: GameStore; onPlay: (n: number) => void }) {
  const entry = store.save.value.levels[level];
  const done = Boolean(entry?.done);
  const current = level === store.save.value.unlocked;
  const flames = flameCount(entry?.stars || (done ? 1 : 0));
  const name = levelName(level);
  const label = done ? t('map.tileDone', { name, flames: `${flames} of 3 flames` }) : current ? t('map.tileNext', { name }) : t('map.tileOpen', { name });
  return (
    <button type="button" class={`level-tile${done ? ' done' : ''}${current ? ' current' : ''}`} aria-label={label} onClick={() => onPlay(level)}>
      <span class="level-num">{shownNumber(level)}</span>
      {done && <Flames count={flames} class="tiny-flames" />}
    </button>
  );
}

function TierSection({ tier, store, onPlay }: { tier: Tier; store: GameStore; onPlay: (n: number) => void }) {
  const unlocked = store.save.value.unlocked;
  const p = tierProgress(tier, store.save.value.levels);
  const more = lockedLine(tier, unlocked);
  return (
    <section class="tier" aria-label={tier.label}>
      <header class="tier-head">
        <h2>{tier.label}</h2>
        <p>{flamesSummary(p)}</p>
        <p class="note">{tierSubline(tier, p)}</p>
      </header>
      <div class="level-grid">
        {tierLevels(tier, unlocked).map((n) => (
          <LevelTile key={n} level={n} store={store} onPlay={onPlay} />
        ))}
      </div>
      {more && <p class="note">{more}</p>}
    </section>
  );
}

/** The tutorial: its ten levels, and a way past them while the player is still inside it. */
function TutorialSection({ store, onPlay, onSkip }: { store: GameStore; onPlay: (n: number) => void; onSkip: () => void }) {
  const unlocked = store.save.value.unlocked;
  const p = tierProgress(TUTORIAL_TIER, store.save.value.levels);
  return (
    <section class="tier" aria-label={TUTORIAL_TIER.label}>
      <header class="tier-head">
        <h2>{TUTORIAL_TIER.label}</h2>
        <p>{flamesSummary(p)}</p>
        <p class="note">{t('map.tutorialDone', { done: p.done, count: p.count ?? 0 })}</p>
      </header>
      <div class="level-grid">
        {tierLevels(TUTORIAL_TIER, unlocked).map((n) => (
          <LevelTile key={n} level={n} store={store} onPlay={onPlay} />
        ))}
      </div>
      {inTutorial(unlocked) && (
        <>
          <p class="note">{t('map.tutorialNote')}</p>
          <Button onClick={onSkip}>{t('home.skipTutorial')}</Button>
        </>
      )}
    </section>
  );
}

/** The level map: the tutorial, one section per board size up to the player's tier, a single padlock preview for the next tier. */
export function LevelsScreen() {
  const { store, nav } = useGame();
  const { open, preview } = mapTiers(store.save.value.unlocked);
  const play = (level: number): void => {
    void startCampaign(store, level).then(() => nav.push('play'));
  };
  return (
    <main class="screen screen-levels screen-safe" data-screen="levels">
      <TopBack />
      <h1 aria-label={t('map.dragonLevels')}>{t('map.title')}</h1>
      <p class="note">{t('map.flamesNote')}</p>
      <TutorialSection store={store} onPlay={play} onSkip={() => void skipTutorialAndPlay(store).then(() => nav.push('play'))} />
      {open.map((tier) => (
        <TierSection key={tier.index} tier={TIERS[tier.index] as Tier} store={store} onPlay={play} />
      ))}
      {preview && (
        <section class="tier locked" aria-label={preview.label}>
          <h2>
            <Icon name="lock" /> {preview.label}
          </h2>
          <p class="note">{previewLine(preview)}</p>
        </section>
      )}
    </main>
  );
}
