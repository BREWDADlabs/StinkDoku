// The two Friends Live privacy switches, shown at the top of Friends and again in Settings. The server owns
// them; what is drawn is the copy in extras.prefs, brought up to date from the server when the switches appear.
import { useEffect } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Toggle } from '../../brand/ui';
import { accountServices } from '../accountServices';
import { privacyOf, refreshPrivacy, setPrivacy } from '../privacy';
import type { GameStore } from '../store/types';

export function PrivacySwitches({ store }: { store: GameStore }) {
  const deps = accountServices().privacy;
  const now = privacyOf(store.extras.value);
  useEffect(() => {
    void refreshPrivacy(store, deps);
  }, []);
  return (
    <>
      <Toggle label={t('privacy.showOnline')} checked={now.showOnline} onChange={(v) => void setPrivacy(store, deps, 'showOnline', v)} />
      <Toggle label={t('privacy.allowChallenges')} checked={now.allowChallenges} onChange={(v) => void setPrivacy(store, deps, 'allowChallenges', v)} />
    </>
  );
}
