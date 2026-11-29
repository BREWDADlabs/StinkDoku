import { en, type StringKey } from './en';

export { en, type StringKey };

/** Looks up a string and fills {placeholders}. An unknown key returns the key itself, so a typo shows up on screen. */
export function t(key: StringKey, params?: Record<string, string | number>): string {
  const text: string = en[key] ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** Items for "{n} more levels": picks the singular key for exactly one. */
export function plural(n: number, one: StringKey, many: StringKey): string {
  return t(n === 1 ? one : many, { n });
}
