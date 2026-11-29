import { describe, expect, it, vi } from 'vitest';
import { acceptRequest, addFriend, declineRequest, loadFriends, newFriendCode, removeFriend, shareText, type FriendsDeps } from './friendsActions';
import { fakeServices } from './settings/fakeServices';

const deps = (): FriendsDeps => fakeServices().friends;
describe('friends actions', () => {
  it('loads the code, friends and incoming challenges together, registering the device first', async () => {
    const d = deps();
    const view = await loadFriends(d);
    expect(d.ensureIdentity).toHaveBeenCalled();
    expect(view).toMatchObject({ friendCode: 'ABC234', friends: [{ nickname: 'Zippy Emberpuff 12' }, { nickname: 'Mossy Gigglescale 31' }], challenges: [{ roomCode: 'ROOM42' }] });
  });
  it('explains a failed load in plain words', async () => {
    const d = deps();
    d.api.list = vi.fn(async () => Promise.reject({ code: 'rate_limited' })) as never;
    expect(await loadFriends(d)).toEqual({ ok: false, message: 'Slow down a moment, then try again.' });
  });
  it('adds by a pasted code (normalized), and refuses a short one without calling the server', async () => {
    const d = deps();
    expect(await addFriend(d, 'abc-234')).toEqual({ ok: true, message: 'New Friend added!' });
    expect(d.api.add).toHaveBeenCalledWith('ABC234');
    expect(await addFriend(d, 'abc')).toEqual({ ok: false, message: 'Friend codes are 6 letters and numbers.' });
    expect(d.api.add).toHaveBeenCalledOnce();
    d.api.add = vi.fn(async () => Promise.reject({ code: 'already_friends' })) as never;
    expect((await addFriend(d, 'ABC234')).message).toBe('You are already friends!');
  });
  it('says "Request sent" when the add became a request', async () => {
    const d = deps();
    d.api.add = vi.fn(async () => ({ requested: true as const, friend: { nickname: 'Puffy Snortwing 42' } })) as never;
    expect(await addFriend(d, 'ABC234')).toEqual({ ok: true, message: 'Request sent' });
  });
  it('accepts and declines an incoming request', async () => {
    const d = deps();
    expect(await acceptRequest(d, 'r1', 'Puffy Snortwing 42')).toEqual({ ok: true, message: 'Puffy Snortwing 42 added!' });
    expect(d.api.acceptRequest).toHaveBeenCalledWith('r1');
    expect(await declineRequest(d, 'r1')).toEqual({ ok: true, message: 'Request declined.' });
    expect(d.api.declineRequest).toHaveBeenCalledWith('r1');
    d.api.acceptRequest = vi.fn(async () => Promise.reject({ code: 'no_request' })) as never;
    expect((await acceptRequest(d, 'r1', 'Puffy Snortwing 42')).message).toBe('That request is gone.');
  });
  it('removes a friend and rotates the code', async () => {
    const d = deps();
    expect(await removeFriend(d, 'f1', 'Zippy')).toEqual({ ok: true, message: 'Zippy removed.' });
    expect(d.api.remove).toHaveBeenCalledWith('f1');
    expect(await newFriendCode(d)).toEqual({ ok: true, message: 'New friend code: XYZ 789' });
  });
  it('words the share text with the spaced code', () => {
    expect(shareText('abc234')).toBe('Add me on StinkDoku! My friend code is ABC 234');
  });
});
