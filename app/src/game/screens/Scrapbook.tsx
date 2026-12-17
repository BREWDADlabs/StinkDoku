import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, showToast } from '../../brand/ui';
import { foundCount, scrapbookSlots, type ScrapbookSlot } from '../../core/scrapbook';
import type { LibraryScene } from '../../platform/scenes';
import { dailyLabel } from '../../core/daily';
import { levelNameLower } from '../../core/numbering';
import { UiArt } from '../art';
import { useGame } from '../context';
import { libraryScenes, listedScenes, sceneLibrary } from '../services';
import { TopBack } from '../TopBack';

function Picture({ scene }: { scene: LibraryScene }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void sceneLibrary().urlFor(scene).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [scene]);
  const [failed, setFailed] = useState(false);
  return src && !failed ? <img src={src} alt={scene.alt} loading="lazy" onError={() => setFailed(true)} /> : <span class="pic-wait" aria-hidden="true" />;
}

/** "Save to this device" for a picture that lives online. Saved pictures also show when the player is offline. */
function SaveControl({ scene }: { scene: LibraryScene }) {
  const lib = sceneLibrary();
  const [saved, setSaved] = useState(lib.isSaved(scene.id));
  const [busy, setBusy] = useState(false);
  if (scene.source === 'bundled') return null; // these ship inside the app already
  if (saved) return <small class="note">{t('scrapbook.saved')}</small>;
  const save = (): void => {
    setBusy(true);
    void lib.download(scene).then((ok) => {
      setBusy(false);
      setSaved(ok);
      if (!ok) showToast(t('scrapbook.saveFail'));
    });
  };
  return (
    <Button variant="text" onClick={save} disabled={busy}>
      {t('scrapbook.save')}
    </Button>
  );
}

function Slot({ slot }: { slot: ScrapbookSlot<LibraryScene> }) {
  const { scene, found } = slot;
  if (!found) {
    return (
      <li class="pic empty" aria-label={t('scrapbook.notFound')}>
        <span class="pic-frame" aria-hidden="true">
          <UiArt name="scrapbook-locked" />
        </span>
        <small class="pic-unlock">{t('scrapbook.unlock')}</small>
      </li>
    );
  }
  const date = dailyLabel(found.first);
  return (
    <li class="pic found">
      <figure>
        <span class="pic-frame">
          <Picture scene={scene} />
        </span>
        <figcaption>
          <strong>{scene.name}</strong>
          <small>{found.level === null ? t('scrapbook.firstOn', { date }) : t('scrapbook.firstOnLevel', { date, name: levelNameLower(found.level) })}</small>
          <SaveControl scene={scene} />
        </figcaption>
      </figure>
    </li>
  );
}

/** Scrapbook: every picture as a slot; ones a level reveal has shown are filled in, the rest are outlines. */
export function ScrapbookScreen() {
  const { store } = useGame();
  const [scenes, setScenes] = useState<LibraryScene[] | null>(null);
  const [listed, setListed] = useState(false);
  useEffect(() => {
    let live = true;
    void libraryScenes().then((all) => live && setScenes((now) => now ?? all));
    void listedScenes().then((all) => live && (setScenes(all), setListed(true)));
    return () => {
      live = false;
    };
  }, []);
  const slots = scrapbookSlots(scenes ?? [], store.extras.value.scenes);
  const found = foundCount(slots);
  return (
    <main class="screen screen-scrapbook screen-safe" data-screen="scrapbook">
      <TopBack />
      <h1>{t('screen.scrapbook')}</h1>
      <p class="note">{listed ? t('scrapbook.count', { n: found, m: slots.length }) : t('scrapbook.loading')}</p>
      <p>{found === 0 && scenes !== null ? t('scrapbook.none') : t('scrapbook.intro')}</p>
      {found === 0 && scenes !== null && <UiArt name="scrapbook-empty" />}
      <ul class="pic-grid">
        {slots.map((s) => (
          <Slot key={s.scene.id} slot={s} />
        ))}
      </ul>
    </main>
  );
}
