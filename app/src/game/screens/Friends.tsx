import { Performer } from '../../brand/Performer';
import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, ListRow, showToast } from '../../brand/ui';
import { normalizeFriendCode } from '../../platform/friends';
import { accountServices } from '../accountServices';
import { UiArt } from '../art';
import { useGame } from '../context';
import { acceptRequest, addFriend, declineRequest, loadFriends, newFriendCode, removeFriend, type FriendsDeps, type FriendsView } from '../friendsActions';
import { inboxOrNull, inviteFlow } from '../live/liveBoot';
import type { GameStore } from '../store/types';
import { CodeCard, FriendRow, liveView, PrivacyCard, RequestsCard, sortFriends } from './FriendsParts';
import { TopBack } from '../TopBack';

const online = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

function FriendsBody({ view, deps, store, reload }: { view: FriendsView; deps: FriendsDeps; store: GameStore; reload: () => void }) {
  const [code, setCode] = useState('');
  const act = async (task: Promise<{ ok: boolean; message: string }>, then: () => void): Promise<void> => {
    const out = await task;
    if (out.message) showToast(out.message);
    if (out.ok) then();
  };
  // Read from the inbox's signals, so a friend's event or a new challenge redraws this with no request.
  const live = liveView(view, inboxOrNull(), Date.now());
  const friends = sortFriends(view.friends, live.stateOf);
  return (
    <>
      <PrivacyCard store={store} />
      <CodeCard code={view.friendCode} onNew={() => void act(newFriendCode(deps), reload)} />
      <RequestsCard requests={view.requests} onAccept={(r) => void act(acceptRequest(deps, r.id, r.nickname), reload)} onDecline={(r) => void act(declineRequest(deps, r.id), reload)} />
      {live.invites.length > 0 && (
        <section class="settings-group" aria-label={t('friends.challenges')}>
          <h2>{t('friends.challenges')}</h2>
          {live.invites.map((c) => (
            <ListRow key={c.roomCode} label={c.fromNickname} detail={t('friends.joinRace')} icon="swords" onClick={() => void inviteFlow().join(c)} />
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
        {friends.map((f) => (
          <FriendRow key={f.id} friend={f} state={live.stateOf(f)} onChallenge={() => void inviteFlow().challenge({ id: f.id, nickname: f.nickname, state: live.stateOf(f) })} onRemove={() => void act(removeFriend(deps, f.id, f.nickname), reload)} />
        ))}
      </section>
    </>
  );
}

/**
 * Friends: the privacy switches, your code, friend requests, incoming challenges, add by code, and your dragons with a challenge
 * button each. The list is loaded once when the screen opens (and again after you add or remove a friend); from
 * then on who is online and which challenges are open come from the live inbox.
 */
export function FriendsScreen() {
  const { store } = useGame();
  const deps = accountServices().friends;
  const [view, setView] = useState<FriendsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = async (): Promise<void> => {
    if (!online()) return setProblem(t('friends.offline'));
    const box = inboxOrNull();
    const mark = box?.mark() ?? 0;
    const res = await loadFriends(deps);
    if ('friends' in res) {
      box?.sync({ challenges: { challenges: res.challenges }, friends: res }, mark); // one truth: what was loaded is what the inbox holds
      setView(res);
      setProblem(null);
      box?.start(); // loading the list registered this device if it was new: its live socket can open now
    } else setProblem(res.message);
  };
  useEffect(() => {
    void load();
  }, []);
  // With the live socket down, invitations and friend states are polled, only while this screen is open.
  useEffect(() => inboxOrNull()?.watch('friends'), []);
  return (
    <main class="screen screen-friends screen-safe" data-screen="friends">
      <TopBack />
      <h1>{t('friends.title')}</h1>
      {problem !== t('friends.offline') && <Performer clip="wave" size="5rem" />}
      <p>{t('friends.intro')}</p>
      {problem && (
        <>
          {problem === t('friends.offline') && <UiArt name="offline" />}
          <p class="note" role="status">
            {problem}
          </p>
          <Button variant="secondary" onClick={() => void load()}>
            {t('friends.retry')}
          </Button>
        </>
      )}
      {!problem && !view && <p class="note">{t('friends.loading')}</p>}
      {view && !problem && <FriendsBody view={view} deps={deps} store={store} reload={() => void load()} />}
    </main>
  );
}
