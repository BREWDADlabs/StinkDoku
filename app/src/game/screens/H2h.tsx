import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Button, ListRow, Segmented, showToast } from '../../brand/ui';
import { normalizeRoomCode } from '../../platform/h2hClient';
import { UiArt } from '../art';
import { accountServices } from '../accountServices';
import { useGame } from '../context';
import { takeH2hIntent } from '../h2hIntent';
import { h2hDefaultSize } from '../../core/h2hSize';
import { H2H_SIZES, h2hState, type H2hState } from '../h2h/session';
import { ChallengeWait } from '../live/ChallengeWait';
import { TopBack } from '../TopBack';
import { isOnline, useOnline } from '../useOnline';
import { startCampaign } from '../levelFlow';
import { cueGo, cueTick } from '../rewardCues';

const online = isOnline;

/** Shares the room code with the system share sheet, or copies it; with neither, the text is shown in a toast. */
function copyOrShare(code: string): void {
  const text = t('h2h.shareText', { code });
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') void navigator.share({ text }).catch(() => undefined);
  else if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(() => showToast(t('h2h.copied')), () => showToast(text));
  else showToast(text);
}

function Menu({ onCreate, onJoin, onQuick, friends }: { onCreate: (n: number) => void; onJoin: (code: string) => void; onQuick: () => void; friends: () => void }) {
  const [code, setCode] = useState('');
  const { store } = useGame();
  const [size, setSize] = useState(String(h2hDefaultSize(store.save.peek(), store.extras.peek().h2hSize)));
  const pick = (next: string): void => {
    setSize(next);
    store.updateExtras((e) => ({ ...e, h2hSize: Number(next) }));
  };
  return (
    <>
      <p>{t('h2h.intro')}</p>
      <Segmented label={t('h2h.size')} value={size} options={H2H_SIZES.map((n) => ({ value: String(n), label: `${n}×${n}` }))} onChange={pick} />
      <p class="note">{t('h2h.sizeNote')}</p>
      <Button variant="primary" full onClick={() => onCreate(Number(size))}>
        <Icon name="home" inline /> {t('h2h.create')}
      </Button>
      <input class="field code" maxLength={6} placeholder={t('h2h.codeField')} aria-label={t('h2h.codeField')} value={code} onInput={(e) => setCode(normalizeRoomCode((e.currentTarget as HTMLInputElement).value))} />
      <Button variant="secondary" full onClick={() => onJoin(code)}>
        {t('h2h.join')}
      </Button>
      <ListRow label={t('h2h.quick')} detail={t('h2h.quickNote')} icon="bolt" onClick={onQuick} />
      <ListRow label={t('h2h.friends')} icon="friends" onClick={friends} />
    </>
  );
}

function Waiting({ st, onCancel }: { st: H2hState; onCancel: () => void }) {
  const title = st.phase === 'searching' ? t('h2h.searchTitle') : st.challenged ? t('h2h.waitFor', { name: st.challenged }) : t('h2h.waitTitle');
  return (
    <>
      <h2>{title}</h2>
      {st.phase === 'searching' ? <p>{t('h2h.searchBody')}</p> : <p class="code-display">{st.roomCode}</p>}
      {st.challenged && <p class="note">{t('h2h.waitNote')}</p>}
      {st.roomCode && (
        <Button variant="secondary" full onClick={() => copyOrShare(st.roomCode as string)}>
          {t('h2h.shareCode')}
        </Button>
      )}
      <Button variant="primary" full onClick={onCancel}>
        {t('h2h.cancel')}
      </Button>
    </>
  );
}

function Lobby({ st, onReady, onLeave }: { st: H2hState; onReady: () => boolean; onLeave: () => void }) {
  // After the tap the button waits. It also waits when the room already has this player as ready (a rejoin),
  // and it is live again when the room clears that (a new round).
  const mine = st.players.find((p) => p.slot === st.slot)?.ready === true;
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    if (!mine) setTapped(false);
  }, [mine]);
  const waiting = tapped || mine;
  return (
    <>
      <h2>{t('h2h.lobby')}</h2>
      {st.players.length < 2 && st.roomCode && !st.challenge && (
        <>
          <p>{t('h2h.roomCodeLabel')}</p>
          <p class="code-display">{st.roomCode}</p>
          <p class="note">{t('h2h.lobbyAlone')}</p>
          <UiArt name="waiting" />
          <Button variant="secondary" full onClick={() => copyOrShare(st.roomCode as string)}>
            {t('h2h.shareCode')}
          </Button>
        </>
      )}
      {st.players.map((p) => (
        <ListRow key={p.slot} label={`${p.slot === st.slot ? t('h2h.you') : ''} ${p.nickname}`.trim()} detail={p.connected === false ? t('h2h.offlinePlayer') : undefined}>
          {p.ready && <Icon name="check" />}
        </ListRow>
      ))}
      <Button variant="primary" full disabled={waiting} onClick={() => setTapped(onReady())}>
        {t(waiting ? 'h2h.readyWaiting' : 'h2h.readyGo')}
      </Button>
      <Button variant="secondary" full onClick={onLeave}>
        {t('h2h.leave')}
      </Button>
    </>
  );
}

/** A tick as the match countdown comes up, and the go when it ends in a board (not when it is called off). */
function CountdownCue(): null {
  useEffect(() => {
    cueTick();
    return () => void (h2hState.peek().phase === 'playing' && cueGo());
  }, []);
  return null;
}

/** Play a friend: menu, then waiting, lobby and countdown; the match itself is on the play screen. */
export function H2hScreen() {
  const { nav, store } = useGame();
  const session = accountServices().h2h;
  const st = h2hState.value;
  // The classic Friends screen (Friends Live off) hands over its challenge's room: host it, or join the one that was sent.
  useEffect(() => {
    const intent = takeH2hIntent();
    if (intent) void session.join(intent.roomCode, intent.kind === 'host' ? intent.challenged : null);
  }, []);
  useEffect(() => {
    if (st.phase === 'playing' && nav.current.value === 'h2h') nav.push('play');
  }, [st.phase]);
  // Leaving this screen before the match leaves a friend challenge for good (for its host that cancels it), so the
  // game that was set aside comes back. Room-code and quick-match rooms stay open.
  useEffect(
    () => () => {
      const now = h2hState.peek();
      if (now.challenge && (now.phase === 'waiting' || now.phase === 'lobby' || now.phase === 'countdown')) session.leave(true);
    },
    [],
  );
  const net = useOnline();
  const leave = (): void => session.leave(true);
  // A friend challenge has no code to share and, when both apps start by themselves, no Ready button.
  const friendWait = st.challenge !== null && (st.phase === 'waiting' || (st.phase === 'lobby' && st.auto));
  const needNet = (run: () => void) => (): void => (online() ? run() : showToast(t('h2h.offline')));
  return (
    <main class="screen screen-h2h screen-safe" data-screen="h2h">
      <TopBack />
      <h1>{t('h2h.title')}</h1>
      {st.phase === 'idle' &&
        (net.online ? (
          <Menu onCreate={(n) => void session.create(n)} onJoin={(c) => void session.join(c)} onQuick={needNet(() => void session.quick())} friends={() => nav.push('friends')} />
        ) : (
          <>
            <UiArt name="offline" />
            <p class="note">{t('h2h.offline')}</p>
            <Button variant="secondary" onClick={net.recheck}>
              {t('h2h.retry')}
            </Button>
            <Button variant="primary" onClick={() => void startCampaign(store, store.save.peek().unlocked).then(() => nav.push('play'))}>
              {t('h2h.playLevel')}
            </Button>
          </>
        ))}
      {friendWait && <ChallengeWait st={st} onLeave={leave} />}
      {!friendWait && (st.phase === 'searching' || st.phase === 'waiting') && <Waiting st={st} onCancel={leave} />}
      {!friendWait && st.phase === 'lobby' && <Lobby st={st} onReady={() => session.ready() !== false} onLeave={leave} />}
      {st.phase === 'countdown' && <CountdownCue />}
      {st.phase === 'countdown' && (
        <>
          <h2>{t('h2h.countdownTitle')}</h2>
          <p>{t('h2h.countdownBody')}</p>
        </>
      )}
    </main>
  );
}
