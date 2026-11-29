import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Typed nicknames stay off in production and in previews: players get an assigned name or their Game Center name.
describe('wrangler.toml', () => {
  const toml = readFileSync('wrangler.toml', 'utf8');
  const section = (name) => {
    const start = toml.indexOf(`\n[${name}]\n`);
    expect(start).toBeGreaterThan(-1);
    const rest = toml.slice(start + name.length + 4);
    return rest.slice(0, rest.search(/\n\[/) === -1 ? undefined : rest.search(/\n\[/));
  };

  it('switches typed nicknames off for production and previews', () => {
    for (const name of ['vars', 'previews.vars']) expect(section(name)).toMatch(/^ALLOW_CUSTOM_NICKNAMES = "false"$/m);
  });
});
