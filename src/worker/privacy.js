// PUT /api/v1/device/privacy (docs/FRIENDS_PROTOCOL.md section 3.3): the two switches a
// player owns. "Show friends when I'm online" and "Let friends challenge me".

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { writePrivacy } from './visibility.js';
import { tellHub } from './notify.js';

const KEYS = ['showOnline', 'allowChallenges'];

// At least one of the two keys, and each one that is present must be a JSON boolean.
function validChange(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const present = KEYS.filter((key) => key in body);
  return present.length > 0 && present.every((key) => typeof body[key] === 'boolean');
}

// PUT /api/v1/device/privacy { showOnline?, allowChallenges? } -> { showOnline, allowChallenges }
export async function putPrivacyRoute(request, env, ctx, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  if (!validChange(parsed.body)) return jsonError('bad_privacy', 400, request);
  const playerId = auth.device.player_id;
  const stored = await writePrivacy(env, playerId, parsed.body);
  // Only a real change of "show online" is news for friends; the hub tells them after the response.
  if (stored.flipped) tellHub(env, ctx, playerId, 'friendChanged', playerId, { showOnline: stored.showOnline });
  return json({ showOnline: stored.showOnline, allowChallenges: stored.allowChallenges }, 200, request);
}
