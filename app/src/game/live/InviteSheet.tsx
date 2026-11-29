// The pop-up for a friend's challenge. Mounted once in the app shell. Whether it may open at
// all is decided by the invitation flow (live/inviteFlow.ts): never in a Daily Race or a match.
import { useEffect } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, Sheet } from '../../brand/ui';
import { inviteFlowOrNull } from './liveBoot';

/** The "{name} wants to race you!" sheet with Join and Not now. Closing it any other way is Not now. */
export function InviteSheet() {
  const flow = inviteFlowOrNull();
  const invite = flow?.sheet.value ?? null;
  const code = invite?.roomCode ?? null;
  // "Seen" means this sheet really was drawn: only then is the challenger told.
  useEffect(() => {
    if (code) flow?.shown(code);
  }, [code]);
  if (!flow || !invite) return null;
  const notNow = (): void => void flow.decline(invite);
  return (
    <Sheet open title={t('invite.title', { name: invite.fromNickname })} onClose={notNow}>
      <p>{t('invite.body')}</p>
      <div class="btn-row">
        <Button variant="primary" onClick={() => void flow.join(invite)}>
          {t('invite.join')}
        </Button>
        <Button variant="secondary" onClick={notNow}>
          {t('invite.notNow')}
        </Button>
      </div>
    </Sheet>
  );
}
