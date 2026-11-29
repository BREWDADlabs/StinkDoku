// Gate for the hidden tester menu (seven taps on the version line in Settings).
// The daily code is made on the server from a Worker secret, so nothing in the app can work it out. The app sends the
// typed code to POST /api/v1/tester/check and opens the menu only on an explicit yes; offline, or on any other
// answer, the menu stays closed. The owner learns today's code with `node tools/tester-code.mjs`.
// Pure module, no DOM.

/** The longest code the app sends; anything longer is refused without asking. */
export const MAX_TESTER_CODE_LENGTH = 64;

/** The typed code as the server compares it: trimmed and lower case. Empty when there is nothing worth sending. */
export function normalizeTesterCode(input: unknown): string {
  const typed = String(input == null ? '' : input).trim().toLowerCase();
  return typed.length > MAX_TESTER_CODE_LENGTH ? '' : typed;
}

/** True only for the server's explicit yes, `{ ok: true }`. */
export function isTesterYes(answer: unknown): boolean {
  return typeof answer === 'object' && answer !== null && (answer as { ok?: unknown }).ok === true;
}
