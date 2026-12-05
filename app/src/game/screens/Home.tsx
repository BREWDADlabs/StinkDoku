import { noWinYet } from '../../core/firstrun';
import { loadCreds } from '../../platform/save';
import { PlayedBefore } from '../play/Coach';
import { useEffect, useState } from 'preact/hooks';
import { Dragon } from '../../brand/Dragon';
import { sharedAnimator } from '../../brand/anim';
import { plural, t } from '../../brand/strings';
import { Button, ListRow } from '../../brand/ui';
import { untilNextDaily } from '../../core/calendar';
import { dailyDoneDate, liveStreak } from '../../core/daily';
import { inTutorial, levelNameLower } from '../../core/numbering';
import { todayUTC } from '../../core/puzzle';
import { useGame } from '../context';
import type { Nav } from '../nav';
import type { GameStore } from '../store/types';
import { resumeTarget } from '../launch';
import { skipTutorialAndPlay, startCampaign } from '../levelFlow';
import { inboxOrNull } from '../live/liveBoot';
import type { Band } from '../home/clipPlayer';
import { useDayBand } from '../home/dayBand';
import { HomeHero } from '../home/HomeHero';

/** The mascot is dragon 03 (slot 2), the green main character. */
const MASCOT_SLOT = 2;

/** The time left until the next daily, as a label that is refreshed every 30 seconds. */
function useCountdown(now: () => number): string {
  const [label, setLabel] = useState(() => untilNextDaily(now()).label);
  useEffect(() => {
    const id = setInterval(() => setLabel(untilNextDaily(now()).label), 30_000);
    return () => clearInterval(id);
  }, [now]);
  return label;
}

/**
 * "Play a friend", with a count on it while friends' challenges are waiting for an answer (read from the live inbox).
 * The count is read out as part of the button's name. A challenge that ran out is not counted.
 */
function FriendTile({ now, onOpen }: { now: number; onOpen: () => void }) {
  const waiting = (inboxOrNull()?.invites.value ?? []).filter((i) => (i.expiresAt ?? Infinity) > now).length;
  return (
    <ListRow label={t('home.friend')} icon="swords" ariaLabel={waiting > 0 ? plural(waiting, 'home.friendInvitesOne', 'home.friendInvites') : undefined} onClick={onOpen}>
      {waiting > 0 && (
        <span class="count-badge" aria-hidden="true">
          {waiting}
        </span>
      )}
    </ListRow>
  );
}

/**
 * The top of Home: the wordmark as the heading, then the hero picture (the green mascot and the purple dreamer). When the
 * game has been left alone long enough, the sleeping mascot takes the picture's place.
 */
function HomeHead({ asleep, band }: { asleep: boolean; band: Band }) {
  return (
    <>
      <h1 class="home-title">
        <span class="wordmark" role="img" aria-label={t('app.name')} />
      </h1>
      <div class={asleep ? 'mascot' : 'mascot has-hero'}>
        {asleep ? <Dragon slot={MASCOT_SLOT} state="sleep" size="9rem" /> : <HomeHero band={band} />}
      </div>
    </>
  );
}

/** A touch on Home starts loading the dragon sheets, before the next screen needs them; the first one also stops the breathing glow (game/motion.css). Never delays the tap. */
function useHomeTouch(): { 'data-touched'?: string; onPointerDown: () => void } {
  const [touched, setTouched] = useState(false);
  return {
    'data-touched': touched ? '' : undefined,
    onPointerDown: () => {
      sharedAnimator();
      setTouched(true);
    },
  };
}

/**
 * The two quiet links under the big Play button, on one row so Home is no taller for them: "Skip the tutorial" while in it, and
 * "Played before? Link a device" until this device has won a level or has an identity.
 */
function HomeLinks({ store, nav, level }: { store: GameStore; nav: Nav; level: number }) {
  const link = noWinYet(store.save.value) && !loadCreds();
  if (!link && !inTutorial(level)) return null; // no empty row: Home stays exactly as tall as it was
  return (
    <div class="home-links">
      {inTutorial(level) && (
        <Button variant="text" onClick={() => void skipTutorialAndPlay(store).then(() => nav.push('play'))}>
          {t('home.skipTutorial')}
        </Button>
      )}
      {link && <PlayedBefore onLinked={() => undefined} />}
    </div>
  );
}

/** Home: the big Play button, the Daily card, Play a friend, and the small buttons. */
export function HomeScreen({ now = () => Date.now() }: { now?: () => number }) {
  const { store, nav } = useGame();
  const save = store.save.value;
  const today = todayUTC();
  // An unfinished level takes the big button ("Resume level 3"); an unfinished daily relabels the Daily button.
  const unfinished = resumeTarget(save, today);
  const resuming = unfinished?.mode === 'campaign';
  const level = unfinished?.mode === 'campaign' ? unfinished.level : save.unlocked;
  const countdown = useCountdown(now);
  const streak = liveStreak(save, today);
  const touch = useHomeTouch();
  const band = useDayBand(now); // the phone's clock, by the hour: morning, day, evening or night (game/home/dayBand.ts)
  return (
    <main class="screen screen-home screen-safe" data-screen="home" {...touch}>
      <HomeHead asleep={store.asleep.value} band={band} />
      <Button
        variant="primary"
        full
        onClick={() => {
          void startCampaign(store, level).then(() => nav.push('play'));
        }}
      >
        {t(resuming ? 'home.resume' : 'home.play', { name: levelNameLower(level) })}
      </Button>
      <HomeLinks store={store} nav={nav} level={level} />
      <section class="daily-card" aria-label={t('home.dailyTitle')}>
        <h2>{t('home.dailyTitle')}</h2>
        <p class="daily-streak">{streak > 0 ? (streak === 1 ? t('home.streakOne') : t('home.streak', { n: streak })) : t('home.noStreak')}</p>
        <p class="daily-next">{dailyDoneDate(save, today) !== null ? t('home.dailyDone') : ''} {t('home.nextIn', { time: countdown })}</p>
        <Button full onClick={() => nav.push('daily')}>
          {t(unfinished?.mode === 'daily' ? 'home.practiceResume' : 'home.dailyPlay')}
        </Button>
      </section>
      {!store.online.value.reachable && (
        <p class="note" role="status">
          {t('offline.body')}
        </p>
      )}
      <FriendTile now={now()} onOpen={() => nav.push('h2h')} />
      <nav class="home-small" aria-label="More">
        <ListRow label={t('home.levels')} icon="map" onClick={() => nav.push('levels')} />
        <ListRow label={t('home.school')} icon="hint" onClick={() => nav.push('school')} />
        <ListRow label={t('home.scrapbook')} icon="grid" onClick={() => nav.push('scrapbook')} />
        <ListRow label={t('home.family')} icon="dragon" onClick={() => nav.push('family')} />
        <ListRow label={t('home.stats')} icon="stats" onClick={() => nav.push('stats')} />
        <ListRow label={t('home.settings')} icon="settings" onClick={() => nav.push('settings')} />
      </nav>
    </main>
  );
}
