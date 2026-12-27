-- The keys of a studio at Apple and Google, and the key of a web game for messages in browsers: worker/outside-keys.ts.
-- Apple and Google take a message, or answer about a purchase, only for the key of the developer, so we hold it: sealed, never given back, and in no backup.
-- Rollback: DROP TABLE outside_key; Take it out of D1_TABLES in worker/end-dates.ts and of CONTROL in worker/backup.ts too. Every studio then types its keys in again, and browsers register again.
CREATE TABLE outside_key (
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL,
  app TEXT, -- Of web_push and google_purchases. NULL: a key of the studio.
  kind TEXT NOT NULL CHECK (kind IN ('apns', 'fcm', 'web_push', 'google_purchases')),
  ids_json TEXT NOT NULL, -- What is no secret: key id, team, bundles, project, package, public key.
  sealed TEXT NOT NULL,
  wrong TEXT, -- The last refusal that a person must fix. A reason of a closed list.
  state_json TEXT, -- Apple's token, sealed. How far refunds were asked. In no backup.
  created INTEGER NOT NULL
) STRICT;
CREATE INDEX outside_key_workspace ON outside_key (workspace);
CREATE UNIQUE INDEX outside_key_app ON outside_key (app, kind) WHERE app IS NOT NULL;
