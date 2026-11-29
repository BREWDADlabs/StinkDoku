import { Segmented, Toggle, showToast } from '../../brand/ui';
import { t } from '../../brand/strings';
import { pageHref } from '../../platform/config';
import { isNative } from '../../platform/native';
import type { Extras, Settings } from '../../platform/saveTypes';
import { useGame } from '../context';
import { AccountSection } from '../settings/AccountSection';
import { PrivacySwitches } from '../settings/PrivacySwitches';
import { VersionLine } from '../tester/VersionLine';
import { setReminder } from '../reminder';
import type { GameStore } from '../store/types';
import { TopBack } from '../TopBack';
import { gameAudio } from '../services';

type Prefs = Extras['prefs'];
const setPref = (store: GameStore, patch: Partial<Prefs>): void => store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, ...patch } }));

function PlayOptions({ store }: { store: GameStore }) {
  const s = store.settings.value;
  const prefs = store.extras.value.prefs;
  return (
    <section class="settings-group" aria-label={t('settings.play')}>
      <Toggle label={t('settings.shade')} checked={s.autoShade} onChange={(v) => store.updateSettings({ autoShade: v })} />
      <Toggle label={t('settings.patterns')} checked={s.patterns} onChange={(v) => store.updateSettings({ patterns: v })} />
      <Toggle label={t('settings.leftHanded')} checked={prefs.leftHanded} onChange={(v) => setPref(store, { leftHanded: v })} />
      <Toggle label={t('settings.relaxed')} checked={prefs.relaxed} onChange={(v) => setPref(store, { relaxed: v })} />
      <p class="note">{t('settings.relaxedNote')}</p>
    </section>
  );
}

function LookOptions({ store }: { store: GameStore }) {
  const s = store.settings.value;
  const prefs = store.extras.value.prefs;
  return (
    <section class="settings-group" aria-label={t('settings.theme')}>
      <p class="seg-caption" aria-hidden="true">{t('settings.theme')}</p>
      <Segmented
        label={t('settings.theme')}
        value={s.theme}
        options={[{ value: 'system', label: t('settings.themeSystem') }, { value: 'light', label: t('settings.themeLight') }, { value: 'dark', label: t('settings.themeDark') }]}
        onChange={(theme: Settings['theme']) => store.updateSettings({ theme })}
      />
      <p class="seg-caption" aria-hidden="true">{t('settings.textSize')}</p>
      <Segmented
        label={t('settings.textSize')}
        value={prefs.textSize}
        options={[{ value: 'normal', label: t('settings.textNormal') }, { value: 'large', label: t('settings.textLarge') }]}
        onChange={(textSize) => setPref(store, { textSize })}
      />
      <p class="seg-caption" aria-hidden="true">{t('settings.motion')}</p>
      <Segmented
        label={t('settings.motion')}
        value={prefs.motion}
        options={[{ value: 'system', label: t('settings.motionSystem') }, { value: 'reduce', label: t('settings.motionReduce') }, { value: 'full', label: t('settings.motionFull') }]}
        onChange={(motion) => setPref(store, { motion })}
      />
    </section>
  );
}

/** Plays a short game sound so a change to the game sounds is heard straight away. */
const previewSound = (): void => {
  gameAudio().unlock();
  gameAudio().play('tap');
};

/** Music and game sounds each have their own switch and volume. Everything here takes effect as it is moved. */
function SoundOptions({ store }: { store: GameStore }) {
  const s = store.settings.value;
  const prefs = store.extras.value.prefs;
  const slider = (key: 'volume' | 'musicVolume') => (e: Event): void => setPref(store, { [key]: Number((e.currentTarget as HTMLInputElement).value) / 100 });
  return (
    <section class="settings-group" aria-label={t('settings.sound')}>
      <Toggle label={t('settings.music')} checked={prefs.music} onChange={(v) => setPref(store, { music: v })} />
      <label class="range-row">
        <span>{t('settings.musicVolume')}</span>
        <input type="range" min="0" max="100" step="5" value={Math.round(prefs.musicVolume * 100)} disabled={!prefs.music} onInput={slider('musicVolume')} />
      </label>
      <Toggle label={t('settings.sound')} checked={s.sound} onChange={(v) => { store.updateSettings({ sound: v }); if (v) previewSound(); }} />
      <label class="range-row">
        <span>{t('settings.soundVolume')}</span>
        <input type="range" min="0" max="100" step="5" value={Math.round(prefs.volume * 100)} disabled={!s.sound} onInput={slider('volume')} onChange={previewSound} />
      </label>
      <Toggle label={t('settings.haptics')} checked={s.haptics} onChange={(v) => store.updateSettings({ haptics: v })} />
    </section>
  );
}

function ReminderOptions({ store }: { store: GameStore }) {
  const s = store.settings.value;
  if (!isNative) return <p class="note">{t('settings.reminderWeb')}</p>;
  const toggle = (on: boolean): void => {
    void setReminder(store, on).then((now) => showToast(on && !now ? t('daily.reminderDenied') : t(on ? 'daily.reminderOn' : 'daily.reminderOff')));
  };
  return (
    <section class="settings-group" aria-label={t('settings.reminder')}>
      <Toggle label={t('settings.reminder')} checked={s.dailyReminder} onChange={toggle} />
      {s.dailyReminder && (
        <label class="range-row">
          <span>{t('settings.reminderTime')}</span>
          <input type="time" value={s.dailyReminderTime} onChange={(e) => store.updateSettings({ dailyReminderTime: (e.currentTarget as HTMLInputElement).value || '17:00' })} />
        </label>
      )}
    </section>
  );
}

/** The two Friends Live switches. The server owns them: they are not part of the settings that sync with the save. */
function PrivacyOptions({ store }: { store: GameStore }) {
  return (
    <section class="settings-group" aria-label={t('privacy.group')}>
      <h2>{t('privacy.group')}</h2>
      <PrivacySwitches store={store} />
    </section>
  );
}

/** Settings: sound, play options, the look, the daily reminder, friends and privacy, then the account rows. */
export function SettingsScreen() {
  const { store } = useGame();
  return (
    <main class="screen screen-settings screen-safe" data-screen="settings">
      <TopBack />
      <h1 aria-label={t('settings.dragonSettings')}>{t('settings.title')}</h1>
      <SoundOptions store={store} />
      <PlayOptions store={store} />
      <LookOptions store={store} />
      <ReminderOptions store={store} />
      <PrivacyOptions store={store} />
      <AccountSection store={store} />
      <nav class="info-links" aria-label="About">
        {(['about', 'privacy', 'support'] as const).map((name) => (
          <a key={name} href={pageHref(name)}>
            {t(`settings.${name}`)}
          </a>
        ))}
      </nav>
      <VersionLine />
    </main>
  );
}
