import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, Sheet, showToast } from '../../brand/ui';
import { isTesterYes, normalizeTesterCode } from '../../core/gate';
import { ApiError } from '../../platform/api';
import { routes } from '../../platform/apiRoutes';
import { BUILD, VERSION, loadSha } from '../../platform/config';
import { TesterMenu } from './TesterMenu';

/** Taps on the version line that open the tester gate. */
export const TAPS_TO_OPEN = 7;

/** Asks the server whether a code is today's; resolves to its answer, throws when it cannot be asked. */
export type TesterCheck = (code: string) => Promise<unknown>;

/**
 * The version line at the foot of Settings. Seven taps ask for today's tester code; the server checks it and the
 * tester menu opens only on its yes. Offline, or on any other answer, the menu stays closed.
 */
export function VersionLine({ reload, check = routes.testerCheck }: { reload?: () => void; check?: TesterCheck }) {
  const taps = useRef(0);
  const [sha, setSha] = useState('');
  useEffect(() => {
    void loadSha().then(setSha);
  }, []);
  const [gate, setGate] = useState(false);
  const [menu, setMenu] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [code, setCode] = useState('');
  const tap = (): void => {
    taps.current += 1;
    if (taps.current < TAPS_TO_OPEN) return;
    taps.current = 0;
    if (unlocked) {
      showToast(t('tester.unlocked'));
      setMenu(true);
    } else setGate(true);
  };
  const [checking, setChecking] = useState(false);
  const submit = async (): Promise<void> => {
    if (checking) return;
    const typed = normalizeTesterCode(code);
    setCode('');
    let yes = false;
    let offline = false;
    if (typed) {
      setChecking(true);
      try {
        yes = isTesterYes(await check(typed));
      } catch (error) {
        offline = error instanceof ApiError && error.code === 'network';
      } finally {
        setChecking(false);
      }
    }
    if (yes) {
      setUnlocked(true);
      setGate(false);
      showToast(t('tester.unlocked'));
      setMenu(true);
    } else showToast(t(offline ? 'tester.offline' : 'tester.badPassword'));
  };
  return (
    <>
      <button type="button" class="version-line" onClick={tap}>
        {t('tester.versionLine', { version: VERSION, build: (BUILD ? t('tester.build', { n: BUILD }) : '') + (sha ? ` · ${sha}` : '') })}
      </button>
      <Sheet open={gate} title={t('tester.gateTitle')} onClose={() => setGate(false)}>
        <p>{t('tester.gateBody')}</p>
        <input class="field" autoCapitalize="none" autoComplete="off" aria-label={t('tester.codeField')} value={code} onInput={(e) => setCode((e.currentTarget as HTMLInputElement).value)} />
        <Button variant="primary" full disabled={checking} onClick={() => void submit()}>
          {t('tester.unlock')}
        </Button>
      </Sheet>
      <TesterMenu open={menu} onClose={() => setMenu(false)} reload={reload} />
    </>
  );
}
