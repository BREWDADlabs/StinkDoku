import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, ListRow, Sheet } from '../../brand/ui';
import type { LinkDevices } from '../../platform/apiTypes';
import { deviceLabel, formatLinkCode } from '../../platform/link';
import { joinLinkCode, listDevices, unlinkDevice, type IdentityDeps } from '../identity';

interface Common {
  deps: IdentityDeps;
  say: (message: string) => void;
  onClose: () => void;
}

/** The three ways in: show a code, enter a code, see devices. */
export function LinkMenuSheet({ open, onClose, go }: { open: boolean; onClose: () => void; go: (panel: 'code' | 'join' | 'devices') => void }) {
  return (
    <Sheet open={open} title={t('link.title')} onClose={onClose}>
      <p>{t('link.body')}</p>
      <ListRow label={t('link.show')} detail={t('link.showNote')} icon="link" onClick={() => go('code')} />
      <ListRow label={t('link.join')} detail={t('link.joinNote')} icon="keyboard" onClick={() => go('join')} />
      <ListRow label={t('link.devices')} detail={t('link.devicesNote')} icon="phone" onClick={() => go('devices')} />
    </Sheet>
  );
}

/** A fresh code, to copy or share. */
export function LinkCodeSheet({ open, code, say, onClose }: { open: boolean; code: string; say: (m: string) => void; onClose: () => void }) {
  const text = formatLinkCode(code);
  const copy = (): void => {
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clip?.writeText) void clip.writeText(text).then(() => say(t('link.copied')), () => say(text));
    else say(text);
  };
  const share = (): void => {
    const message = t('link.shareText', { code: text });
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') void navigator.share({ text: message }).catch(() => undefined);
    else copy();
  };
  return (
    <Sheet open={open} title={t('link.codeTitle')} onClose={onClose}>
      <p>{t('link.codeBody')}</p>
      <p class="code-display" aria-label={text}>
        {text}
      </p>
      <p class="note">{t('link.codeNote')}</p>
      <p class="note">{t('link.codeWarn')}</p>
      <div class="btn-row">
        <Button variant="secondary" onClick={copy}>
          {t('link.copy')}
        </Button>
        <Button variant="secondary" onClick={share}>
          {t('link.share')}
        </Button>
      </div>
      <Button variant="primary" full onClick={onClose}>
        {t('settings.back')}
      </Button>
    </Sheet>
  );
}

/** Type the code from the other device. */
export function LinkJoinSheet({ open, deps, say, onClose, onLinked }: { open: boolean; onLinked?: () => void } & Common) {
  const [code, setCode] = useState('');
  const go = async (): Promise<void> => {
    const out = await joinLinkCode(deps, code);
    say(out.message);
    if (out.ok) {
      onClose();
      onLinked?.();
    }
  };
  return (
    <Sheet open={open} title={t('link.joinTitle')} onClose={onClose}>
      <p>{t('link.joinBody')}</p>
      <input class="field code" maxLength={9} placeholder={t('link.joinField')} aria-label={t('link.joinField')} value={code} onInput={(e) => setCode((e.currentTarget as HTMLInputElement).value)} />
      <Button variant="primary" full onClick={() => void go()}>
        {t('link.joinGo')}
      </Button>
    </Sheet>
  );
}

/** Linked devices, each with an Unlink button (when there is more than one). */
export function DevicesSheet({ open, deps, say, onClose }: { open: boolean } & Common) {
  const [list, setList] = useState<LinkDevices | null>(null);
  const load = async (): Promise<void> => {
    const res = await listDevices(deps);
    if ('devices' in res) setList(res);
    else say(res.message);
  };
  useEffect(() => {
    if (open) void load();
  }, [open]);
  const unlink = async (id: string): Promise<void> => {
    say((await unlinkDevice(deps, id)).message);
    await load();
  };
  const count = list?.count ?? 0;
  return (
    <Sheet open={open} title={t('link.devicesTitle')} onClose={onClose}>
      <p>{t('link.devicesBody')}</p>
      {list?.devices.map((d) => {
        const name = deviceLabel(d.platform as string | undefined);
        return (
          <ListRow key={d.id} label={d.thisDevice ? `${name} (${t('link.thisDevice')})` : name}>
            {count > 1 && (
              <Button variant="text" onClick={() => void unlink(d.id)}>
                {t('link.unlink')}
              </Button>
            )}
          </ListRow>
        );
      })}
      <p class="note">{count > 1 ? t('link.devicesNote2') : t('link.onlyOne')}</p>
    </Sheet>
  );
}
