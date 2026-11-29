-- Assigned names only.
--
-- Typed nicknames are switched off (ALLOW_CUSTOM_NICKNAMES = "false" in wrangler.toml) and Game Center
-- display names are no longer taken either. This migration replaces every stored nickname that is not an
-- assigned name with a freshly assigned one. The player keeps its id, devices, friends, streaks, results and
-- friend code; only `players.nickname` changes.
--
-- An assigned name is `Adjective DragonWord NN` from the lists in src/worker/nickname.js. Every other name
-- (typed, a Game Center name, an unverified Play Games name) is replaced.
--
-- Forward only. The old names are not kept anywhere.

-- The two word lists of src/worker/nickname.js (test/worker/assigned-names.test.js checks they match).
CREATE TABLE _assigned_words (kind TEXT NOT NULL, word TEXT NOT NULL);

INSERT INTO _assigned_words (kind, word) VALUES
  ('adjective', 'Puffy'),
  ('adjective', 'Snorty'),
  ('adjective', 'Sneezy'),
  ('adjective', 'Wobbly'),
  ('adjective', 'Grumpy'),
  ('adjective', 'Sleepy'),
  ('adjective', 'Sparkly'),
  ('adjective', 'Farty'),
  ('adjective', 'Bubbly'),
  ('adjective', 'Stinky'),
  ('adjective', 'Happy'),
  ('adjective', 'Zippy'),
  ('adjective', 'Chubby'),
  ('adjective', 'Sneaky'),
  ('adjective', 'Wiggly'),
  ('adjective', 'Burpy'),
  ('adjective', 'Giggly'),
  ('adjective', 'Dizzy'),
  ('adjective', 'Cuddly'),
  ('adjective', 'Smiley'),
  ('adjective', 'Fuzzy'),
  ('adjective', 'Squishy'),
  ('adjective', 'Bouncy'),
  ('adjective', 'Cheeky'),
  ('adjective', 'Drowsy'),
  ('adjective', 'Feisty'),
  ('adjective', 'Peppy'),
  ('adjective', 'Snoozy'),
  ('adjective', 'Tiny'),
  ('adjective', 'Brave'),
  ('adjective', 'Silly'),
  ('adjective', 'Perky'),
  ('adjective', 'Nosey'),
  ('adjective', 'Mighty'),
  ('dragon', 'Snortwing'),
  ('dragon', 'Flufftail'),
  ('dragon', 'Puffsnout'),
  ('dragon', 'Gigglefang'),
  ('dragon', 'Wobbleclaw'),
  ('dragon', 'Sparkhorn'),
  ('dragon', 'Grumblescale'),
  ('dragon', 'Sneezewing'),
  ('dragon', 'Stinkbreath'),
  ('dragon', 'Burpfire'),
  ('dragon', 'Dizzywing'),
  ('dragon', 'Noodlefang'),
  ('dragon', 'Cuddleclaw'),
  ('dragon', 'Snoresnout'),
  ('dragon', 'Belchwing'),
  ('dragon', 'Rumbletail'),
  ('dragon', 'Puffpaw'),
  ('dragon', 'Wigglefang'),
  ('dragon', 'Snifflesnout'),
  ('dragon', 'Happyclaw'),
  ('dragon', 'Twinkletooth'),
  ('dragon', 'Slumberwing'),
  ('dragon', 'Fizzlefang'),
  ('dragon', 'Chompsnout'),
  ('dragon', 'Blinkwing'),
  ('dragon', 'Thimbleclaw'),
  ('dragon', 'Squishywing'),
  ('dragon', 'Bumblesnout'),
  ('dragon', 'Munchkinclaw'),
  ('dragon', 'Popsiclewing'),
  ('dragon', 'Tootsiehorn'),
  ('dragon', 'Waffleclaw'),
  ('dragon', 'Nibbletail'),
  ('dragon', 'Dozywing');

-- A new name per player: the subqueries name the outer row, so they run again for each player.
UPDATE players
   SET nickname =
         (SELECT word FROM _assigned_words WHERE kind = 'adjective' AND players.id IS NOT NULL ORDER BY random() LIMIT 1)
         || ' ' ||
         (SELECT word FROM _assigned_words WHERE kind = 'dragon' AND players.id IS NOT NULL ORDER BY random() LIMIT 1)
         || ' ' ||
         substr('0' || (abs(random()) % 100), -2)
 WHERE NOT EXISTS (
         SELECT 1 FROM _assigned_words a JOIN _assigned_words d ON a.kind = 'adjective' AND d.kind = 'dragon'
          WHERE players.nickname GLOB a.word || ' ' || d.word || ' [0-9][0-9]');

DROP TABLE _assigned_words;
