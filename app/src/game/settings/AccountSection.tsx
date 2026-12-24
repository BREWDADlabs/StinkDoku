import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { ListRow, showToast } from '../../brand/ui';
import { platformStatus, platformSignIn } from '../platformLink';
import { lb } from '../../platform/leaderboards';
import { accountServices } from '../accountServices';
import { deleteMyData, resetProgress, showLinkCode } from '../identity';
import type { GameStore } from '../store/types';
import { ConfirmSheet, PlatformSheet } from './ConfirmSheets';
import { DevicesSheet, LinkCodeSheet, LinkJoinSheet, LinkMenuSheet } from './LinkSheets';
import { NicknameSheet } from './NicknameSheet';

type Panel = 'nickname' | 'link' | 'code' | 'join' | 'devices' | 'reset' | 'delete' | 'platform' | null;
interface Done {
  title: string;
  text: string;
}

const online = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

/** The account rows of Settings: nickname, link a device, platform sign-in, Reset progress, Delete my data. */
export function AccountSection({ store }: { store: GameStore }) {
  const svc = accountServices();
  const [panel, setPanel] = useState<Panel>(null);
  const [code, setCode] = useState('');
  const [platform, setPlatform] = useState<{ platform: string; label: string } | null>(null);
  const [done, setDone] = useState<Done>({ title: '', text: '' });
  useEffect(() => {
    void platformStatus(svc.platform).then(setPlatform);
  }, []);
  const close = (): void => setPanel(null);
  const needsNet = (open: () => void) => (): void => (online() ? open() : showToast(t('account.offline')));
  // With no online identity there is nothing on a server to delete, so Delete my data also works offline.
  const deleteNeedsNet = (open: () => void) => (): void => (svc.identity.loadCreds() ? needsNet(open)() : open());
  const showCode = async (): Promise<void> => {
    const res = await showLinkCode(svc.identity);
    if ('code' in res) {
      setCode(res.code);
      setPanel('code');
    } else showToast(res.message);
  };
  const openDone = (next: Done): void => {
    setDone(next);
    setPanel('platform');
  };
  const signIn = async (): Promise<void> => {
    const res = await platformSignIn(svc.platform);
    if (res.kind === 'unavailable' || res.kind === 'failed') showToast(res.message);
    else if (res.kind === 'connected') openDone({ title: res.title, text: res.text });
    else showToast(t('platform.signedIn'));
  };
  const run = async (task: Promise<{ message: string }>): Promise<void> => {
    close();
    showToast((await task).message);
  };
  return (
    <>
    <section class="settings-group" aria-label={t('account.title')}>
      <h2>{t('account.title')}</h2>
      <ListRow label={t('account.nickname')} detail={svc.identity.loadCreds()?.nickname ?? t('account.nicknameNone')} icon="dragon" onClick={needsNet(() => setPanel('nickname'))} />
      <ListRow label={t('account.link')} detail={t('account.linkNote')} icon="link" onClick={needsNet(() => setPanel('link'))} />
      {platform && <ListRow label={t('account.platform', { name: platform.label })} detail={t('account.platformNote', { name: platform.label })} icon="gamepad" onClick={needsNet(() => void signIn())} />}
      {lb.enabled() && <ListRow label={t('race.gc')} icon="trophy" onClick={() => void lb.showLeaderboards().then((r) => r.ok || showToast(t(r.reason === 'not_signed_in' ? 'race.gcSignIn' : 'race.gcDown')))} />}
    </section>
    <section class="settings-group" aria-label={t('account.startOver')}>
      <h2>{t('account.startOver')}</h2>
      <ListRow label={t('account.reset')} icon="restart" onClick={() => setPanel('reset')} />
      <ListRow label={t('account.delete')} icon="trash" onClick={deleteNeedsNet(() => setPanel('delete'))} />
    </section>
      <NicknameSheet open={panel === 'nickname'} deps={svc.identity} say={showToast} onClose={close} />
      <LinkMenuSheet open={panel === 'link'} onClose={close} go={(next) => (next === 'code' ? void showCode() : setPanel(next))} />
      <LinkCodeSheet open={panel === 'code'} code={code} say={showToast} onClose={close} />
      <LinkJoinSheet open={panel === 'join'} deps={svc.identity} say={showToast} onClose={close} />
      <DevicesSheet open={panel === 'devices'} deps={svc.identity} say={showToast} onClose={close} />
      <ConfirmSheet open={panel === 'reset'} prefix="reset" keepKey="reset.keep" onConfirm={() => void run(resetProgress(store, svc.identity))} onClose={close} />
      <ConfirmSheet open={panel === 'delete'} prefix="delete" keepKey="delete.cancel" onConfirm={() => void run(deleteMyData(store, svc.identity))} onClose={close} />
      <PlatformSheet open={panel === 'platform'} {...done} onClose={close} />
    </>
  );
}
