-- Removes the never-used `display_name` column from `device_platforms`. No client
-- ever sent a platform display name, so the server does not keep a field for one.
--
-- Apply locally:   npx wrangler d1 migrations apply stinkdoku --local
-- Apply remotely:  npx wrangler d1 migrations apply stinkdoku --remote
ALTER TABLE device_platforms DROP COLUMN display_name;
