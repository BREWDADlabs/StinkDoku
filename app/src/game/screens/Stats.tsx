import { useState } from 'preact/hooks';
import { t, type StringKey } from '../../brand/strings';
import { Button, Sheet, StatCard } from '../../brand/ui';
import { BADGES, earned } from '../../core/badges';
import { liveStreak } from '../../core/daily';
import { averageSeconds, dragonsPlaced, levelsWon, statsBySize } from '../../core/stats';
import { formatTime } from '../../core/time';
import { todayUTC } from '../../core/puzzle';
import { badgeSrc } from '../badgeArt';
import { useGame } from '../context';
import { TopBack } from '../TopBack';

function BadgeList({ have }: { have: Set<string> }) {
  return (
    <ul class="badge-list">
      {BADGES.map((b) => {
        const got = have.has(b.id);
        return (
          <li key={b.id} class={got ? 'badge got' : 'badge'} data-badge={b.id}>
            <img class="badge-pic" src={badgeSrc(b.id)} alt="" width="48" height="48" loading="lazy" decoding="async" draggable={false} onError={(e) => void (e.currentTarget.hidden = true)} />
            <strong>{t(`badge.${b.id}` as StringKey)}</strong>
            <span class="note">{t(`badge.${b.id}.how` as StringKey)}</span>
            <small>{got ? t('badges.earned') : t('badges.locked')}</small>
          </li>
        );
      })}
    </ul>
  );
}

/** Stats: the totals, a row per board size, and the badges sheet. */
export function StatsScreen() {
  const { store } = useGame();
  const [badges, setBadges] = useState(false);
  const save = store.save.value;
  const sizes = statsBySize(save.levels);
  const have = new Set(earned(save, store.extras.value));
  return (
    <main class="screen screen-stats screen-safe" data-screen="stats">
      <TopBack />
      <h1>{t('screen.stats')}</h1>
      <div class="stat-grid">
        <StatCard label={t('stats.levelsWon')}>{levelsWon(save.levels)}</StatCard>
        <StatCard label={t('stats.dragons')}>{dragonsPlaced(save.stats)}</StatCard>
        <StatCard label={t('stats.flames')}>{save.stats.stars || 0}</StatCard>
        <StatCard label={t('stats.streak')}>{liveStreak(save, todayUTC())}</StatCard>
        <StatCard label={t('stats.bestStreak')}>{save.stats.bestStreak || 0}</StatCard>
        <StatCard label={t('stats.avgTime')}>{formatTime(averageSeconds(save.stats))}</StatCard>
      </div>
      <h2>{t('stats.bySize')}</h2>
      {sizes.length === 0 ? (
        <p class="note">{t('stats.noGames')}</p>
      ) : (
        <table class="size-table">
          <thead>
            <tr>
              <th scope="col">{t('stats.sizeCol')}</th>
              <th scope="col">{t('stats.games')}</th>
              <th scope="col">{t('stats.avg')}</th>
              <th scope="col">{t('stats.best')}</th>
              <th scope="col">{t('stats.flames')}</th>
            </tr>
          </thead>
          <tbody>
            {sizes.map((r) => (
              <tr key={r.n} data-size={r.n}>
                <th scope="row">{t('stats.size', { n: r.n })}</th>
                <td>{r.games}</td>
                <td>{r.avgSeconds ? formatTime(r.avgSeconds) : '–'}</td>
                <td>{r.bestSeconds ? formatTime(r.bestSeconds) : '–'}</td>
                <td>{r.flames}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Button variant="secondary" full onClick={() => setBadges(true)}>
        {t('stats.badgesOpen', { n: have.size, m: BADGES.length })}
      </Button>
      <Sheet open={badges} title={t('badges.title')} onClose={() => setBadges(false)}>
        <BadgeList have={have} />
      </Sheet>
    </main>
  );
}
