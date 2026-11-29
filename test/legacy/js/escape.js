// HTML escaping for text that is placed into markup built as a string.
//
// The game builds its sheets with template strings and innerHTML. Anything that is not
// written by us (a nickname, a platform display name, a code or an id from the server)
// must pass through esc() first, so it is shown as text and can never become markup or
// break out of an attribute. Safe for element content and for quoted attribute values.

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

export function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"'`]/g, (char) => ENTITIES[char]);
}
