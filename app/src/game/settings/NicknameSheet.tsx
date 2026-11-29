import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, ListRow, Sheet } from '../../brand/ui';
import type { NicknameOptions } from '../../platform/apiTypes';
import { chooseNickname, nicknameOptions, randomNickname } from '../identity';
import type { IdentityDeps } from '../identity';

export interface NicknameSheetProps {
  open: boolean;
  deps: IdentityDeps;
  say: (message: string) => void;
  onClose: () => void;
}

/** Pick a dragon name: server-suggested assigned names, more of them, or a random one. Names cannot be typed. */
export function NicknameSheet({ open, deps, say, onClose }: NicknameSheetProps) {
  const [options, setOptions] = useState<NicknameOptions | null>(null);
  useEffect(() => {
    if (open) void nicknameOptions(deps).then(setOptions);
  }, [open]);
  const finish = async (run: Promise<{ ok: boolean; message: string }>): Promise<void> => {
    const out = await run;
    say(out.message);
    if (out.ok) onClose();
  };
  const reroll = async (): Promise<void> => setOptions(await nicknameOptions(deps));
  return (
    <Sheet open={open} title={t('nick.title')} onClose={onClose}>
      <p>{t('nick.body')}</p>
      {options === null && <p class="note">{t('nick.loading')}</p>}
      {options?.options.map((name) => (
        <ListRow key={name} label={name} onClick={() => void finish(chooseNickname(deps, name))} />
      ))}
      <Button variant="text" onClick={() => void reroll()}>
        {t('nick.more')}
      </Button>
      <Button variant="text" onClick={() => void finish(randomNickname(deps))}>
        {t('settings.reroll')}
      </Button>
    </Sheet>
  );
}
