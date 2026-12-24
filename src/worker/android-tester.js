// Android tester sign-up API, plus the redirect for the old tester page URLs.
//
// The tester page is not on the game domain (play.stinkdoku.com is for the live game only).
// Its old addresses, /android-tester and /tester (with a trailing slash, .html or
// /index.html), answer 301 -> https://stinkdoku.com/beta/ (TESTER_PAGE_URL).
// wrangler.toml run_worker_first lists those paths so the Worker sees them before the assets.
//
// The sign-up route below is switched off in wrangler.toml (ANDROID_TESTER_EMAIL_ENABLED)
// and nothing on the beta page calls either route.
//
// GET  /api/v1/android-tester/config  -> what the page should show (no secrets).
// POST /api/v1/android-tester         -> optional email, stored in the TESTERS D1 database.
//
// Config lives in wrangler.toml [vars] / [previews.vars]:
//   ANDROID_TESTER_EMAIL_ENABLED  "true" shows the optional email step; anything else hides it
//                                 and this endpoint answers 404 email_disabled.
//   ANDROID_TESTER_GROUP_URL      the Google Group testers join first. Empty = "coming soon".
//   ANDROID_TESTER_GROUP_EMAIL    the group's address, shown under step 1. Empty hides it.
//
// This endpoint never sends email. It stores only the address and a timestamp.
// The client IP is used only as a rate-limit key (same as device registration); it is not stored.
import { json, jsonError, readJson, nowMs } from './util.js';
import { allow, ipKey } from './ratelimit.js';

export const PLAY_OPT_IN_URL = 'https://play.google.com/apps/testing/com.brewdadlabs.stinkdoku';
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.brewdadlabs.stinkdoku';
export const TESTER_PAGE_URL = 'https://stinkdoku.com/beta/';

// Old tester page paths on the game domain, after removing a trailing slash, ".html" and "/index".
const OLD_TESTER_PATHS = new Set(['/android-tester', '/tester']);

// 301 to the beta page on stinkdoku.com for the old tester URLs; null for anything else.
export function testerPageRedirect(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const path = new URL(request.url).pathname.toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\.html$/, '')
    .replace(/\/index$/, '');
  if (!OLD_TESTER_PATHS.has(path)) return null;
  return new Response(null, {
    status: 301,
    headers: { Location: TESTER_PAGE_URL, 'Cache-Control': 'public, max-age=3600' },
  });
}

// Deliberately simple: one @, a dot in the domain, no spaces, 254 chars max.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+$/;

export function emailEnabled(env) {
  return String((env && env.ANDROID_TESTER_EMAIL_ENABLED) || '').toLowerCase() === 'true';
}

export function groupUrl(env) {
  const raw = String((env && env.ANDROID_TESTER_GROUP_URL) || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function groupEmail(env) {
  return normalizeEmail((env && env.ANDROID_TESTER_GROUP_EMAIL) || '') || '';
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  return EMAIL_RE.test(email) ? email : null;
}

export function androidTesterConfigRoute(request, env) {
  const res = json({
    emailEnabled: emailEnabled(env),
    groupUrl: groupUrl(env),
    groupEmail: groupEmail(env),
    optInUrl: PLAY_OPT_IN_URL,
    playUrl: PLAY_STORE_URL,
  }, 200, request);
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function androidTesterSignupRoute(request, env) {
  if (!emailEnabled(env)) return jsonError('email_disabled', 404, request);
  if (!env.TESTERS) return jsonError('unavailable', 503, request);
  const ip = ipKey(request.headers.get('cf-connecting-ip'));
  if (!(await allow(env.RL_TESTER, ip))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request, 1024);
  if (parsed.error) return parsed.error;
  const body = parsed.body && typeof parsed.body === 'object' ? parsed.body : {};

  // Honeypot: a hidden field people never see. Pretend it worked and store nothing.
  if (typeof body.website === 'string' && body.website.trim() !== '') return json({ ok: true }, 200, request);

  if (body.consent !== true) return jsonError('consent_required', 400, request);
  const email = normalizeEmail(body.email);
  if (!email) return jsonError('bad_email', 400, request);

  await env.TESTERS.prepare('insert or ignore into android_testers (email, created_at) values (?, ?)')
    .bind(email, nowMs(env))
    .run();
  return json({ ok: true }, 200, request);
}
