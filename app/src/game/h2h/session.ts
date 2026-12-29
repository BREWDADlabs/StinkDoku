// Head-to-head sessions: rooms, quick match, lobby, countdown, the live match and the result. The board is the
// normal board in mode 'h2h' (no pause, no hints, no undo); this session mirrors each mark to the server, which keeps
// the score, and shows the opponent's progress. The socket, its close codes and its reconnect limits are in
// platform/h2hClient.ts.
import { effect } from '@preact/signals';
import { t } from '../../brand/strings';
import { type Mark } from '../../core/board';
import { todayUTC } from '../../core/puzzle';
import { H2HClient, h2hErrorText, h2hFailureText, normalizeRoomCode, quickMatchSocketUrl, roomSocketUrl, type Failure, type H2hHandlers } from '../../platform/h2hClient';
import { raceBoard } from '../race/controller';
import type { GameStore } from '../store/types';
import { h2hState, idleState, OPPONENT, reasonText, type ExitInfo, type H2hState, type Opponent, type Player } from './state';

export * from './state';

export interface H2hDeps {
  store: GameStore;
  newClient: (handlers: H2hHandlers) => H2HClient;
  createRoom: (n: number) => Promise<{ roomCode: string }>;
  ensureIdentity: () => Promise<boolean>;
  /** A new online identity after the room did not know this device; null when that failed. */
  recover: () => Promise<unknown>;
  say: (message: string) => void;
  haptic?: (kind: string) => void;
  /** The one exit: called once whenever a session ends, whatever ended it (the parked game is put back from here). */
  onExit?: (exit: ExitInfo) => void;
}

type Msg = Record<string, unknown> & { type: string };

export interface H2hSession {
  /** Makes a room with a random board of size n (6 to 9; the server picks the puzzle). */
  create(n?: number): Promise<void>;
  join(code: string, challenged?: string | null): Promise<void>;
  quick(): Promise<void>;
  /** Opens the room of a friend challenge as its host or guest (hello says auto). False when nothing was connected. */
  challenge(code: string, name: string, role: 'host' | 'guest'): Promise<boolean>;
  /** Tells the room this player is ready. False when it could not be sent (no connection right now). */
  ready(): boolean;
  forfeit(): void;
  rematch(): void;
  /** Leaves for good (silent: no message). */
  leave(silent?: boolean): void;
  dispose(): void;
}

/** The board sizes a host can pick for a room, and the one chosen at first. */
export const H2H_SIZES = [6, 7, 8, 9] as const;
export const H2H_DEFAULT_SIZE = 9;

class Session implements H2hSession {
  private client: H2HClient | null = null;
  private seq = 0;
  private sent: Mark[] = [];
  private reauth: 'none' | 'pending' | 'done' = 'none';
  private pending: { n: number; regions: number[] } | null = null;
  /** A match board was opened in this session. */
  private started = false;
  /** The room said it is a friend challenge room. */
  private challengeRoom = false;
  private readonly stops: (() => void)[];

  constructor(private readonly deps: H2hDeps) {
    // Mirrors the board to the server: every changed mark, and every wrong dragon (which stores no mark).
    this.stops = [effect(() => this.mirrorMarks()), effect(() => this.mirrorWrong())];
  }

  private get store(): GameStore {
    return this.deps.store;
  }

  private set(patch: Partial<H2hState>): void {
    h2hState.value = { ...h2hState.value, ...patch };
  }

  private mirrorMarks(): void {
    const play = this.store.play.value;
    if (this.store.mode.value !== 'h2h' || h2hState.peek().phase !== 'playing' || !play) return;
    play.marks.forEach((m, index) => {
      if (m !== this.sent[index]) this.client?.send({ type: 'mark', seq: ++this.seq, index, mark: m });
    });
    this.sent = [...play.marks];
  }

  private mirrorWrong(): void {
    const batch = this.store.events.value;
    if (this.store.mode.peek() !== 'h2h' || h2hState.peek().phase !== 'playing') return;
    for (const e of batch.items) if (e.type === 'wrong') this.client?.send({ type: 'mark', seq: ++this.seq, index: e.index, mark: 2 });
  }

  /** The one way out of a session: closes it, says why, and calls the exit hook. */
  private drop(message?: string): void {
    const st = h2hState.value;
    const open = this.client !== null || st.phase !== 'idle';
    const exit: ExitInfo = { roomCode: st.roomCode, challenge: st.challenge, started: this.started };
    this.client?.close();
    this.client = null;
    this.reauth = 'none';
    this.pending = null;
    this.started = this.challengeRoom = false;
    h2hState.value = idleState();
    if (message) this.deps.say(message);
    if (open) this.deps.onExit?.(exit);
  }

  private begin(info: { regions: number[]; yourMarks?: number[]; yourHearts?: number; opponent?: Partial<Opponent> }): void {
    const puzzle = raceBoard(info.regions);
    this.store.startPlay({ mode: 'h2h', puzzle, date: todayUTC() });
    const cells = puzzle.n * puzzle.n;
    const marks = (info.yourMarks && info.yourMarks.length === cells ? [...info.yourMarks] : Array<number>(cells).fill(0)) as Mark[];
    this.store.patchPlay((p) => ({ ...p, marks, puffs: info.yourHearts ?? p.puffs }));
    this.sent = [...marks];
    this.started = true;
    const o = info.opponent;
    this.set({ phase: 'playing', result: null, ...(o ? { opponent: { ...h2hState.value.opponent, dragons: o.dragons ?? 0, hearts: o.hearts ?? 3, connected: o.connected !== false } } : {}) });
    this.deps.say('Go!');
  }

  private over(data: Msg): void {
    // Before any match there is no board and no result to show: the room is gone (the host called it off).
    if (!this.started) return this.drop(t('invite.raceCalledOff'));
    const winner = data.winner as number | null | undefined;
    const won = winner === h2hState.value.slot;
    const lost = Boolean(winner) && !won;
    this.store.patchPlay((p) => ({ ...p, done: true }));
    this.set({ phase: 'over', result: { won, lost, draw: !winner, reason: reasonText(String(data.reason ?? ''), won, lost) } });
    if (won) this.deps.haptic?.('success');
    else if (lost) this.deps.haptic?.('heavy');
  }

  private opponentName(players: Player[], slot: number | null): string {
    const st = h2hState.value;
    return players.find((p) => p.slot !== slot)?.nickname ?? st.challenged ?? st.opponent.name;
  }

  private onLobby(players: Player[], extra: Partial<H2hState> = {}, reason?: unknown): void {
    const st = h2hState.value;
    const slot = extra.slot ?? st.slot;
    const notice = reason === 'not_connected' || reason === 'guest_missing' ? reason : null;
    // A countdown that was called off is off on screen too; its late `start` then opens nothing.
    if (notice === 'not_connected' && st.phase === 'countdown') {
      this.pending = null;
      extra = { ...extra, phase: 'lobby' };
    }
    const auto = st.challenge !== null && this.challengeRoom && players.length > 0 && players.every((p) => p.auto === true);
    this.set({ players, ...extra, auto, notice, opponent: { ...st.opponent, name: this.opponentName(players, slot) } });
  }

  private onOpponentProgress(data: Msg): void {
    const size = this.store.play.peek()?.puzzle.n ?? 6;
    const o = h2hState.value.opponent;
    if ((data.dragons as number) >= size && o.dragons < size) this.deps.haptic?.('heavy');
    this.set({ opponent: { ...o, dragons: data.dragons as number, hearts: data.hearts as number } });
  }

  private onMatched(data: Msg): void {
    const code = normalizeRoomCode(data.roomCode);
    this.client?.close();
    if (code.length !== 6) return this.drop('Could not join the match. Try again!');
    void this.connect(code, false, null);
  }

  private onError(data: Msg): void {
    if (data.code === 'bad_auth') return this.reauth === 'none' ? void this.recoverAndRejoin() : this.deps.say('Could not join the match. Try again!');
    const text = h2hErrorText(String(data.code));
    if (text) this.deps.say(text);
  }

  /** One server message. */
  private onMessage(data: Msg): void {
    if (h2hState.value.phase === 'idle' && !this.client) return;
    switch (data.type) {
      case 'matched': return this.onMatched(data);
      case 'welcome':
        this.challengeRoom = data.challenge === true;
        return this.onLobby((data.players as Player[]) ?? [], { slot: (data.you as { slot: number }).slot, phase: 'lobby' });
      case 'lobby': return this.onLobby((data.players as Player[]) ?? [], {}, data.reason);
      case 'countdown':
        this.pending = { n: data.n as number, regions: data.regions as number[] };
        // A rematch: the last result and the last score go away with the last board.
        return this.set({ phase: 'countdown', result: null, opponent: { ...h2hState.value.opponent, dragons: 0, hearts: 3 } });
      case 'start': return this.pending ? this.begin(this.pending) : undefined;
      case 'state': return this.begin({ regions: data.regions as number[], yourMarks: data.yourMarks as number[], yourHearts: data.yourHearts as number, opponent: data.opponent as Opponent });
      case 'mark_result': return data.ok === false ? this.store.patchPlay((p) => ({ ...p, puffs: data.hearts as number })) : undefined;
      case 'opponent_progress': return this.onOpponentProgress(data);
      case 'opponent_status': return this.set({ opponent: { ...h2hState.value.opponent, connected: Boolean(data.connected) } });
      case 'game_over': return this.over(data);
      case 'room_full': return this.drop('That room is already full.');
      case 'no_match': return this.drop('No dragons around. Try again!');
      case 'error': return this.onError(data);
      default: return undefined;
    }
  }

  /** The room did not know this device: get a new identity and join again, once. */
  private async recoverAndRejoin(): Promise<void> {
    const mine = this.client;
    this.reauth = 'pending';
    const creds = await this.deps.recover();
    if (this.client !== mine || !mine) return;
    this.reauth = 'done';
    if (creds && mine.url) mine.connect(mine.url, h2hState.value.challenge ? { auto: true } : undefined);
    else this.drop('Could not join the match. Try again!');
  }

  private onFailed(failure: Failure): void {
    if (this.reauth === 'pending') return;
    const st = h2hState.value;
    if (st.phase === 'over') return void this.client?.close();
    // A friend challenge whose room cannot be reached has run out (the room is gone, or the host called it off).
    this.drop(st.challenge && st.slot === null ? t('invite.ranOut') : h2hFailureText(failure, { joined: st.slot !== null, quick: st.roomCode === null }));
  }

  private async connect(code: string | null, quick: boolean, challenged: string | null, challenge: 'host' | 'guest' | null = null): Promise<void> {
    this.client = this.deps.newClient({ message: (m) => this.onMessage(m as Msg), status: (s) => !s.connected && this.deps.say('Connection lost. Reconnecting…'), failed: (f) => this.onFailed(f) });
    h2hState.value = { ...idleState(), phase: quick ? 'searching' : 'waiting', roomCode: quick ? null : code, challenged, challenge, opponent: { ...OPPONENT, name: challenged ?? 'Opponent' } };
    const url = quick ? quickMatchSocketUrl() : roomSocketUrl(code as string);
    if (challenge) this.client.connect(url, { auto: true });
    else this.client.connect(url);
  }

  async create(n: number = H2H_DEFAULT_SIZE): Promise<void> {
    if (!(await this.deps.ensureIdentity())) return;
    try {
      await this.connect((await this.deps.createRoom(n)).roomCode, false, null);
    } catch (error) {
      this.deps.say((error as { message?: string })?.message ?? 'Could not create a room.');
    }
  }

  async join(code: string, challenged: string | null = null): Promise<void> {
    const room = normalizeRoomCode(code);
    if (room.length !== 6) return this.deps.say('Enter the 6-letter room code.');
    if (await this.deps.ensureIdentity()) await this.connect(room, false, challenged);
  }

  async quick(): Promise<void> {
    if (await this.deps.ensureIdentity()) await this.connect(null, true, null);
  }

  async challenge(code: string, name: string, role: 'host' | 'guest'): Promise<boolean> {
    const room = normalizeRoomCode(code);
    if (room.length !== 6 || !(await this.deps.ensureIdentity())) return false;
    await this.connect(room, false, name, role);
    return true;
  }

  ready(): boolean {
    return this.client?.send({ type: 'ready' }) === true;
  }

  forfeit(): void {
    this.client?.send({ type: 'forfeit' });
  }

  rematch(): void {
    if (this.client?.send({ type: 'rematch' })) this.deps.say('Rematch requested. Waiting for the other dragon.');
  }

  leave(silent = false): void {
    this.drop(silent ? undefined : 'Left the match.');
  }

  dispose(): void {
    this.stops.forEach((stop) => stop());
    this.client?.close();
  }
}

export const createH2hSession = (deps: H2hDeps): H2hSession => new Session(deps);
