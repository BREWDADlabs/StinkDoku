#!/usr/bin/env node
// Prints the hidden tester menu code for a UTC day (default: today). Usage: node tools/tester-code.mjs [YYYY-MM-DD]
// The code is made from the TESTER_CODE_SECRET Worker secret, which this tool reads from the environment. It never
// prints or stores the secret. Type the secret at a hidden prompt so it stays out of the shell history:
//   read -rs TESTER_CODE_SECRET && export TESTER_CODE_SECRET && node tools/tester-code.mjs; unset TESTER_CODE_SECRET
import { MIN_SECRET_LENGTH, testerCode, testerSecret } from '../src/worker/tester-code.js';

const day = process.argv[2] || new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
  console.error('Usage: TESTER_CODE_SECRET=... node tools/tester-code.mjs [YYYY-MM-DD]');
  process.exit(1);
}
const secret = testerSecret(process.env);
if (!secret) {
  console.error(`TESTER_CODE_SECRET is not set (or is shorter than ${MIN_SECRET_LENGTH} characters). Use the same value as the Worker secret.`);
  process.exit(1);
}
console.log(await testerCode(secret, day));
console.error(`(good for the UTC day ${day} only; type it after 7 taps on the version line in Settings, online)`);
