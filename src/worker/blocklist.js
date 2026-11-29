// A starter blocklist for typed nicknames. Typed names are taken only when
// ALLOW_CUSTOM_NICKNAMES === 'true' (it is "false" in wrangler.toml), so today every
// nickname is an assigned one and this list is a safeguard.
//
// Matching is done against a lower-cased, leetspeak-normalized, punctuation-stripped
// string (see normalizeForBlocklist in nickname.js), so keep every term lowercase
// and without punctuation. This is deliberately a modest starter list — extend it
// as needed; it never needs to be exhaustive because presets are the default.
// Terms that are blocked wherever they appear in the name (long or unmistakable).
export const BLOCKED_TERMS = [
  'asshole', 'bastard', 'bitch', 'bollocks', 'bullshit', 'chink', 'cunt', 'douche',
  'faggot', 'fuck', 'goddamn', 'hitler', 'molest', 'nazi', 'nigga', 'nigger',
  'paedo', 'penis', 'pussy', 'retard', 'shit', 'slut', 'whore',
];

// Short terms that sit inside ordinary words ("Grape", "Classy", "Peacock", "Spicy", "Scrappy"). They are blocked only
// as a word of their own (or its plural), so those names are allowed. The cost: a glued form such as "BigDick" is not
// caught by these; the long terms above and the preset names (the default) cover the rest.
export const BLOCKED_WORDS = [
  'arse', 'ass', 'cock', 'crap', 'damn', 'dick', 'dyke', 'fag', 'kys', 'paki',
  'pedo', 'piss', 'porn', 'rape', 'spic', 'tits', 'wtf', 'xxx',
];

// `normalized` is the whole name, lower-cased with leetspeak mapped and punctuation and spaces removed.
// `words` is the same normalization applied to each space-separated word.
export function containsBlocked(normalized, words) {
  const text = String(normalized == null ? '' : normalized);
  if (!text) return false;
  if (BLOCKED_TERMS.some((term) => text.includes(term))) return true;
  const list = Array.isArray(words) && words.length ? words : [text];
  const hit = (word) => BLOCKED_WORDS.some((term) => word === term || word === term + 's' || word === term + 'es');
  // each word on its own, and all the words run together ("a s s")
  return list.some(hit) || hit(list.join(''));
}
