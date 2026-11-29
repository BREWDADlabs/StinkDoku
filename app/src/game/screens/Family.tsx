import { Dragon } from '../../brand/Dragon';
import { VOICES } from '../../brand/voices';
import { DRAGONS, type DragonInfo } from '../../brand/dragons';
import { t, plural } from '../../brand/strings';
import { placedCount } from '../../core/scrapbook';
import { useGame } from '../context';
import { TopBack } from '../TopBack';

function FamilyCard({ d, i, n }: { d: DragonInfo; i: number; n: number }) {
  return (
    <li class="family-row" data-slot={i}>
      <Dragon slot={i} size="7.5rem" index={i} />
      <div>
        <strong>{VOICES[i]?.name}</strong>
        <p class="family-flaw">{d.trait}</p>
        <p class="family-flaw">{t('family.flaw')} {d.flaw}</p>
        <p class="family-flaw">{t('family.learning')} {d.learning}</p>
        <p class={n === 0 ? 'note' : 'family-count'}>{n === 0 ? t('family.placedNone') : plural(n, 'family.placedOne', 'family.placedMany')}</p>
      </div>
    </li>
  );
}

/** Family: the nine dragons as cards, each with its picture, a trait line and how many times it has been placed. */
export function FamilyScreen() {
  const { store } = useGame();
  const counts = store.extras.value.dragonCounts;
  return (
    <main class="screen screen-family screen-safe" data-screen="family">
      <TopBack />
      <h1>{t('screen.family')}</h1>
      <p>{t('family.intro')}</p>
      <ul class="family-list">
        {DRAGONS.map((d, i) => (
          <FamilyCard key={d.slot} d={d} i={i} n={placedCount(counts, i)} />
        ))}
      </ul>
    </main>
  );
}
