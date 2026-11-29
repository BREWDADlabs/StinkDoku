import { Performer } from '../../brand/Performer';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Button, ListRow, showToast } from '../../brand/ui';
import type { Friend } from '../../platform/apiTypes';
import { normalizeFriendCode } from '../../platform/friends';
import { accountServices } from '../accountServices';
import { useGame } from '../context';
import { acceptChallenge, acceptRequest, addFriend, challengeFriend, declineRequest, loadFriends, newFriendCode, removeFriend, type FriendsDeps, type FriendsView } from '../friendsActions';
import { TopBack } from '../TopBack';
import { CodeCard, RequestsCard, RemoveFriendButton } from './FriendsParts';

const online = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

/** One friend: streak, record against you, and the challenge and remove buttons. */
function FriendRow({ friend, onChallenge, onRemove }: { friend: Friend; onChallenge: () => void; onRemove: () => void }) {
  const vs = friend.vsMe ?? { wins: 0, losses: 0 };
  return (
    <ListRow label={friend.nickname} detail={`${t('friends.streak', { n: friend.streak ?? 0 })} · ${t('friends.vsMe', { w: vs.wins, l: vs.losses })}${friend.playedToday ? ` · ${t('friends.playedToday')}` : ''}`}>
      <button type="button" class="small-btn" aria-label={t('friends.challenge', { name: friend.nickname })} onClick={onChallenge}>
        <Icon name="swords" />
      </button>
      <RemoveFriendButton name={friend.nickname} onRemove={onRemove} />
    </ListRow>
  );
}

function FriendsBody({ view, deps, reload, go }: { view: FriendsView; deps: FriendsDeps; reload: () => void; go: () => void }) {
  const [code, setCode] = useState('');
  const act = async (task: Promise<{ ok: boolean; message: string }>, then: () => void): Promise<void> => {
    const out = await task;
    if (out.message) showToast(out.message);
    if (out.ok) then();
  };
  return (
    <>
      <CodeCard code={view.friendCode} onNew={() => void act(newFriendCode(deps), reload)} />
      <RequestsCard requests={view.requests} onAccept={(r) => void act(acceptRequest(deps, r.id, r.nickname), reload)} onDecline={(r) => void act(declineRequest(deps, r.id), reload)} />
      {view.challenges.length > 0 && (
        <section class="settings-group" aria-label={t('friends.challenges')}>
          <h2>{t('friends.challenges')}</h2>
          {view.challenges.map((c) => (
            <ListRow key={c.roomCode} label={c.fromNickname} detail={t('friends.joinRace')} icon="swords" onClick={() => void act(acceptChallenge(deps, c.roomCode), go)} />
          ))}
        </section>
      )}
      <section class="settings-group" aria-label={t('friends.add')}>
        <h2>{t('friends.add')}</h2>
        <input class="field code" maxLength={8} placeholder={t('friends.addField')} aria-label={t('friends.addField')} value={code} onInput={(e) => setCode(normalizeFriendCode((e.currentTarget as HTMLInputElement).value))} />
        <Button variant="secondary" full onClick={() => void act(addFriend(deps, code), () => (setCode(''), reload()))}>
          {t('friends.addGo')}
        </Button>
      </section>
      <section class="settings-group" aria-label={t('friends.yours', { n: view.friends.length })}>
        <h2>{t('friends.yours', { n: view.friends.length })}</h2>
        {view.friends.length === 0 && <p class="note">{t('friends.none')}</p>}
        {view.friends.map((f) => (
          <FriendRow key={f.id} friend={f} onChallenge={() => void act(challengeFriend(deps, f.id, f.nickname), go)} onRemove={() => void act(removeFriend(deps, f.id, f.nickname), reload)} />
        ))}
      </section>
    </>
  );
}

/**
 * The classic Friends screen, used while the Friends Live switch is off: your code, incoming challenges, add by code, and
 * your dragons with a challenge button each. Everything comes from the one load; nothing here is live.
 */
export function FriendsClassicScreen() {
  const { nav } = useGame();
  const deps = accountServices().friends;
  const [view, setView] = useState<FriendsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = async (): Promise<void> => {
    if (!online()) return setProblem(t('friends.offline'));
    const res = await loadFriends(deps);
    if ('friends' in res) {
      setView(res);
      setProblem(null);
    } else setProblem(res.message);
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <main class="screen screen-friends screen-safe" data-screen="friends">
      <TopBack />
      <h1>{t('friends.title')}</h1>
      <Performer clip="wave" size="5rem" />
      <p>{t('friends.intro')}</p>
      {problem && (
        <>
          <p class="note" role="status">
            {problem}
          </p>
          <Button variant="secondary" onClick={() => void load()}>
            {t('friends.retry')}
          </Button>
        </>
      )}
      {!problem && !view && <p class="note">{t('friends.loading')}</p>}
      {view && !problem && <FriendsBody view={view} deps={deps} reload={() => void load()} go={() => nav.push('h2h')} />}
    </main>
  );
}
