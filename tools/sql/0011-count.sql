-- Read only: what migrations/0011_assigned_names.sql would do to the stored nicknames, as counts.
-- It returns no names and changes nothing. Same rule as the migration, in the same order:
--   kept_assigned     the name is `Adjective DragonWord NN` from src/worker/nickname.js
--   replaced          every other name (typed names and Game Center names)
-- Run before the cutover:
--   npx wrangler d1 execute stinkdoku --remote --file tools/sql/0011-count.sql
-- test/worker/assigned-names.test.js checks these counts against what the migration changes.
WITH words (kind, word) AS (
  VALUES
    ('adjective', 'Puffy'), ('adjective', 'Snorty'), ('adjective', 'Sneezy'), ('adjective', 'Wobbly'), ('adjective', 'Grumpy'), ('adjective', 'Sleepy'),
    ('adjective', 'Sparkly'), ('adjective', 'Farty'), ('adjective', 'Bubbly'), ('adjective', 'Stinky'), ('adjective', 'Happy'), ('adjective', 'Zippy'),
    ('adjective', 'Chubby'), ('adjective', 'Sneaky'), ('adjective', 'Wiggly'), ('adjective', 'Burpy'), ('adjective', 'Giggly'), ('adjective', 'Dizzy'),
    ('adjective', 'Cuddly'), ('adjective', 'Smiley'), ('adjective', 'Fuzzy'), ('adjective', 'Squishy'), ('adjective', 'Bouncy'), ('adjective', 'Cheeky'),
    ('adjective', 'Drowsy'), ('adjective', 'Feisty'), ('adjective', 'Peppy'), ('adjective', 'Snoozy'), ('adjective', 'Tiny'), ('adjective', 'Brave'),
    ('adjective', 'Silly'), ('adjective', 'Perky'), ('adjective', 'Nosey'), ('adjective', 'Mighty'), ('dragon', 'Snortwing'), ('dragon', 'Flufftail'),
    ('dragon', 'Puffsnout'), ('dragon', 'Gigglefang'), ('dragon', 'Wobbleclaw'), ('dragon', 'Sparkhorn'), ('dragon', 'Grumblescale'), ('dragon', 'Sneezewing'),
    ('dragon', 'Stinkbreath'), ('dragon', 'Burpfire'), ('dragon', 'Dizzywing'), ('dragon', 'Noodlefang'), ('dragon', 'Cuddleclaw'), ('dragon', 'Snoresnout'),
    ('dragon', 'Belchwing'), ('dragon', 'Rumbletail'), ('dragon', 'Puffpaw'), ('dragon', 'Wigglefang'), ('dragon', 'Snifflesnout'), ('dragon', 'Happyclaw'),
    ('dragon', 'Twinkletooth'), ('dragon', 'Slumberwing'), ('dragon', 'Fizzlefang'), ('dragon', 'Chompsnout'), ('dragon', 'Blinkwing'), ('dragon', 'Thimbleclaw'),
    ('dragon', 'Squishywing'), ('dragon', 'Bumblesnout'), ('dragon', 'Munchkinclaw'), ('dragon', 'Popsiclewing'), ('dragon', 'Tootsiehorn'), ('dragon', 'Waffleclaw'),
    ('dragon', 'Nibbletail'), ('dragon', 'Dozywing')
),
outcome AS (
  SELECT CASE
           WHEN EXISTS (
             SELECT 1 FROM words a JOIN words d ON a.kind = 'adjective' AND d.kind = 'dragon'
              WHERE p.nickname GLOB a.word || ' ' || d.word || ' [0-9][0-9]') THEN 'kept_assigned'
           ELSE 'replaced'
         END AS outcome
    FROM players p
)
SELECT outcome, count(*) AS players FROM outcome GROUP BY outcome ORDER BY outcome;
