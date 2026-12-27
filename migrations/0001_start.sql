-- The start: every table of the control data. worker/end-dates.ts has the end date of each, and test/person.test.ts holds the two equal.
-- Nobody uses this yet, so a change to a table goes into this file.
-- Times are in milliseconds, except in the tables of Better Auth. A column without a CHECK for its list has none on purpose: SQLite cannot change one.

-- A studio. The code and the database call it a workspace.
CREATE TABLE workspace (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  frozen INTEGER, -- When we stopped it. Its people, agents and keys get no further.
  created INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'active', -- worker/gate.ts holds the list.
  state_until INTEGER, -- When the next move is due.
  warned INTEGER, -- The last warning that was really sent, in days: 30, 7 or 1.
  limits_json TEXT, -- What the desk allows this one.
  logo TEXT, -- NULL: the page draws one from the id. 'own:<n>': one of our drawings, 0 to 11. Else the id of a picture.
  -- The client ids at Google and at Apple, for players who sign in inside a game: worker/calls/sign-in.ts. Two lists as JSON.
  -- They are public values that stand in every copy of the game. We hold no secret of Google or Apple, and no table of the players who signed in.
  google_clients TEXT NOT NULL DEFAULT '[]',
  apple_clients TEXT NOT NULL DEFAULT '[]',
  own_limits TEXT, -- The spending limits that the studio wrote: worker/guard.ts. NULL: it uses those of the copy, which are the row `limits` of ops_setting.
  guard TEXT, -- What the studio has left, and what is full.
  viewer_messages INTEGER NOT NULL DEFAULT 0, -- 1: viewers of this studio read what players write. An owner or an admin turns it on.
  player_mail INTEGER NOT NULL DEFAULT 0 -- 1: the owner of the copy lets this studio send codes to players by email, on the desk. Their own studios need no yes.
) STRICT;

CREATE TABLE app (
  id TEXT PRIMARY KEY, -- Random, and for ever. The app's object has this name.
  workspace TEXT NOT NULL REFERENCES workspace (id),
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('eu')), -- Where the object is. It can never change.
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'suspended', 'restoring', 'deleting')), -- A deletion that stopped half way goes on with the next daily job.
  created INTEGER NOT NULL,
  test_of TEXT REFERENCES app (id), -- The live app that this test app belongs to: a copy of its setup, with a clock of its own and no real players. NULL for a live app.
  logo TEXT, -- As for a studio.
  banner TEXT, -- The id of a picture of kind 'banner'. The banners of its boards, goals and the rest stand in its setup.
  limits_json TEXT, -- The spending limits of the app. NULL: it uses those of the studio.
  guard TEXT,
  rewound_json TEXT, -- While its object stands at an earlier minute, for a copy of it: the way back to now. The app is closed then. worker/backup.ts.
  UNIQUE (workspace, name)
) STRICT;
CREATE UNIQUE INDEX app_test_of ON app (test_of) WHERE test_of IS NOT NULL;

CREATE TABLE api_key (
  hash TEXT PRIMARY KEY, -- SHA-256 in hex. We never store a key.
  app TEXT NOT NULL REFERENCES app (id),
  prefix TEXT NOT NULL, -- The first 12 characters, so that a person can tell two keys apart.
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'full' CHECK (kind IN ('full', 'send', 'read')), -- What it may do: worker/which-key.ts. It never changes, and a rotation keeps it.
  created_by TEXT, -- The id of a person.
  created INTEGER NOT NULL,
  last_used INTEGER,
  revoked INTEGER
) STRICT;
CREATE INDEX api_key_app ON api_key (app);

CREATE TABLE public_key (
  key TEXT PRIMARY KEY, -- sr_pk_ and 32 characters. No secret: it stands in the pages of the game.
  app TEXT NOT NULL REFERENCES app (id),
  name TEXT NOT NULL,
  origins_json TEXT NOT NULL, -- The websites that may use it. An empty list stops every website, and leaves phone games and servers.
  created_by TEXT, -- The id of a person.
  created INTEGER NOT NULL,
  revoked INTEGER
) STRICT;
CREATE INDEX public_key_app ON public_key (app);

-- Totals that each app's object copies here, so that the ops desk never has to wake an app.
CREATE TABLE usage_day (
  app TEXT NOT NULL,
  day TEXT NOT NULL,
  events INTEGER NOT NULL,
  requests INTEGER NOT NULL,
  players INTEGER NOT NULL,
  month_players INTEGER NOT NULL,
  refused_json TEXT NOT NULL,
  rows_written INTEGER NOT NULL,
  storage INTEGER NOT NULL,
  rows_read INTEGER NOT NULL DEFAULT 0,
  busy_ms INTEGER NOT NULL DEFAULT 0,
  neurons INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app, day)
) STRICT, WITHOUT ROWID;

-- What no app that is there used: the use of deleted apps, and of the products outside an app. `workspace` is '' for the copy itself.
CREATE TABLE spend_day (
  day TEXT NOT NULL,
  workspace TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  busy_ms INTEGER NOT NULL DEFAULT 0,
  neurons INTEGER NOT NULL DEFAULT 0,
  worker_requests INTEGER NOT NULL DEFAULT 0,
  d1_read INTEGER NOT NULL DEFAULT 0,
  d1_written INTEGER NOT NULL DEFAULT 0,
  r2_a INTEGER NOT NULL DEFAULT 0,
  r2_b INTEGER NOT NULL DEFAULT 0,
  mails INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, workspace)
) STRICT, WITHOUT ROWID;

-- The deleted list a second time. If an app's object goes back to an older copy, this list removes the players again.
CREATE TABLE deleted_player (
  app TEXT NOT NULL,
  hash TEXT NOT NULL,
  at INTEGER NOT NULL, -- Nothing from before this moment comes back.
  received INTEGER NOT NULL, -- When we were told. The end date counts from here.
  PRIMARY KEY (app, hash)
) STRICT, WITHOUT ROWID;

-- One line for each change to an account, an app, a key, a role or a plan. Ids only.
CREATE TABLE trail (
  id INTEGER PRIMARY KEY,
  workspace TEXT NOT NULL,
  app TEXT,
  who TEXT NOT NULL,
  via TEXT, -- The client id of the agent that did it for them.
  what TEXT NOT NULL,
  time INTEGER NOT NULL
) STRICT;
CREATE INDEX trail_workspace ON trail (workspace, time);
-- For the copy that a person takes of their own data: what they did, and what others did about them.
CREATE INDEX trail_who ON trail (who, time);
CREATE INDEX trail_about ON trail (time) WHERE what GLOB 'member.*' OR what GLOB 'agent.stop *';

-- Sign-in for developers, and the connections of their agents.
-- This part is what `bunx auth generate` 1.7.31 makes from worker/auth.ts. Better Auth owns these names. Its dates are ISO texts.
-- We never fill user.name, user.image, session.ipAddress, session.userAgent or account: nobody signs in with a provider.
CREATE TABLE "user" (
  "id" text not null primary key,
  "name" text not null,
  "email" text not null unique,
  "emailVerified" integer not null,
  "image" text,
  "createdAt" date not null,
  "updatedAt" date not null
);
CREATE TABLE "session" (
  "id" text not null primary key,
  "expiresAt" date not null,
  "token" text not null unique,
  "createdAt" date not null,
  "updatedAt" date not null,
  "ipAddress" text,
  "userAgent" text,
  "userId" text not null references "user" ("id") on delete cascade
);
CREATE TABLE "account" (
  "id" text not null primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" text not null references "user" ("id") on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" date,
  "refreshTokenExpiresAt" date,
  "scope" text,
  "password" text,
  "createdAt" date not null,
  "updatedAt" date not null
);
CREATE TABLE "verification" (
  "id" text not null primary key,
  "identifier" text not null,
  "value" text not null,
  "expiresAt" date not null,
  "createdAt" date not null,
  "updatedAt" date not null
);
CREATE TABLE "oauthClient" (
  "id" text not null primary key,
  "clientId" text not null unique,
  "clientSecret" text,
  "clientDiscoveryId" text,
  "disabled" integer,
  "skipConsent" integer,
  "enableEndSession" integer,
  "subjectType" text,
  "scopes" text,
  "clientCredentialsScopes" text,
  "userId" text references "user" ("id") on delete cascade,
  "createdAt" date,
  "updatedAt" date,
  "name" text,
  "uri" text,
  "icon" text,
  "contacts" text,
  "tos" text,
  "policy" text,
  "softwareId" text,
  "softwareVersion" text,
  "softwareStatement" text,
  "redirectUris" text not null,
  "postLogoutRedirectUris" text,
  "backchannelLogoutUri" text,
  "backchannelLogoutSessionRequired" integer,
  "tokenEndpointAuthMethod" text,
  "applicationType" text,
  "jwks" text,
  "jwksUri" text,
  "grantTypes" text,
  "responseTypes" text,
  "requirePKCE" integer,
  "dpopBoundAccessTokens" integer,
  "referenceId" text,
  "metadata" text
);
CREATE TABLE "oauthResource" (
  "id" text not null primary key,
  "identifier" text not null unique,
  "name" text not null,
  "accessTokenTtl" integer,
  "refreshTokenTtl" integer,
  "signingAlgorithm" text,
  "signingKeyId" text,
  "allowedScopes" text,
  "customClaims" text,
  "dpopBoundAccessTokensRequired" integer,
  "disabled" integer,
  "createdAt" date,
  "updatedAt" date,
  "policyVersion" integer,
  "metadata" text
);
CREATE TABLE "oauthClientResource" (
  "id" text not null primary key,
  "clientId" text not null references "oauthClient" ("clientId") on delete cascade,
  "resourceId" text not null references "oauthResource" ("identifier") on delete cascade,
  "metadata" text,
  "createdAt" date
);
CREATE TABLE "oauthRefreshToken" (
  "id" text not null primary key,
  "token" text not null unique,
  "clientId" text not null references "oauthClient" ("clientId") on delete cascade,
  "sessionId" text references "session" ("id") on delete set null,
  "userId" text not null references "user" ("id") on delete cascade,
  "referenceId" text,
  "authorizationCodeId" text,
  "resources" text,
  "requestedUserInfoClaims" text,
  "expiresAt" date not null,
  "createdAt" date not null,
  "revoked" date,
  "rotatedAt" date,
  "rotationReplayResponse" text,
  "rotationReplayExpiresAt" date,
  "authTime" date,
  "confirmation" text,
  "scopes" text not null
);
CREATE TABLE "oauthAccessToken" (
  "id" text not null primary key,
  "token" text not null unique,
  "clientId" text not null references "oauthClient" ("clientId") on delete cascade,
  "sessionId" text references "session" ("id") on delete set null,
  "userId" text references "user" ("id") on delete cascade,
  "referenceId" text,
  "authorizationCodeId" text,
  "resources" text,
  "requestedUserInfoClaims" text,
  "refreshId" text references "oauthRefreshToken" ("id") on delete cascade,
  "expiresAt" date not null,
  "createdAt" date not null,
  "revoked" date,
  "confirmation" text,
  "scopes" text not null
);
CREATE TABLE "oauthConsent" (
  "id" text not null primary key,
  "clientId" text not null references "oauthClient" ("clientId") on delete cascade,
  "userId" text references "user" ("id") on delete cascade,
  "referenceId" text,
  "resources" text,
  "requestedUserInfoClaims" text,
  "scopes" text not null,
  "createdAt" date not null,
  "updatedAt" date not null
);
CREATE TABLE "oauthClientAssertion" (
  "id" text not null primary key,
  "expiresAt" date not null
);
CREATE INDEX "session_userId_idx" on "session" ("userId");
CREATE INDEX "account_userId_idx" on "account" ("userId");
CREATE INDEX "verification_identifier_idx" on "verification" ("identifier");
CREATE INDEX "oauthClient_userId_idx" on "oauthClient" ("userId");
CREATE INDEX "oauthClientResource_clientId_idx" on "oauthClientResource" ("clientId");
CREATE INDEX "oauthClientResource_resourceId_idx" on "oauthClientResource" ("resourceId");
CREATE INDEX "oauthRefreshToken_clientId_idx" on "oauthRefreshToken" ("clientId");
CREATE INDEX "oauthRefreshToken_sessionId_idx" on "oauthRefreshToken" ("sessionId");
CREATE INDEX "oauthRefreshToken_userId_idx" on "oauthRefreshToken" ("userId");
CREATE INDEX "oauthRefreshToken_authorizationCodeId_idx" on "oauthRefreshToken" ("authorizationCodeId");
CREATE INDEX "oauthAccessToken_clientId_idx" on "oauthAccessToken" ("clientId");
CREATE INDEX "oauthAccessToken_sessionId_idx" on "oauthAccessToken" ("sessionId");
CREATE INDEX "oauthAccessToken_userId_idx" on "oauthAccessToken" ("userId");
CREATE INDEX "oauthAccessToken_authorizationCodeId_idx" on "oauthAccessToken" ("authorizationCodeId");
CREATE INDEX "oauthAccessToken_refreshId_idx" on "oauthAccessToken" ("refreshId");
CREATE INDEX "oauthConsent_clientId_idx" on "oauthConsent" ("clientId");
CREATE INDEX "oauthConsent_userId_idx" on "oauthConsent" ("userId");
CREATE UNIQUE INDEX "oauthClientResource_clientId_resourceId_uidx" on "oauthClientResource" ("clientId", "resourceId");

-- A person can stop an agent at the same moment as that agent renews its sign-in. Without this, the new token would outlive the approval.
CREATE TRIGGER refresh_token_needs_approval BEFORE INSERT ON "oauthRefreshToken"
WHEN NOT EXISTS (SELECT 1 FROM "oauthConsent" WHERE clientId = NEW.clientId AND userId = NEW.userId)
BEGIN SELECT RAISE(ABORT, 'no approval'); END;

-- From here on the tables are ours again. A frozen person who deletes the account stays out for a year. All that is left is a keyed hash of the address.
CREATE TABLE barred (
  hash TEXT PRIMARY KEY,
  until INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Who may enter a workspace. A person's first workspace is made with them.
CREATE TABLE member (
  workspace TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  created INTEGER NOT NULL,
  PRIMARY KEY (workspace, user)
) STRICT, WITHOUT ROWID;
CREATE INDEX member_user ON member (user);
CREATE UNIQUE INDEX member_owner ON member (workspace) WHERE role = 'owner'; -- One owner for each studio.

-- People that we stopped. Their own studios have `frozen` as well.
CREATE TABLE frozen_person (
  user TEXT PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  created INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- When each login was last used, for those that nobody uses: worker/quiet-logins.ts.
CREATE TABLE last_sign_in (
  user TEXT PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  month TEXT NOT NULL, -- Such as '2026-12', in UTC. No day and no time: the end of a login needs no more.
  warned INTEGER -- When our mail about the deletion went out, in milliseconds. NULL: none did. The next sign-in takes it away.
) STRICT, WITHOUT ROWID;

-- The one studio that an agent of a person reaches. No row means no access. It goes when the person leaves the studio.
CREATE TABLE agent_studio (
  user TEXT NOT NULL,
  client TEXT NOT NULL, -- The client id of the agent.
  workspace TEXT NOT NULL,
  created INTEGER NOT NULL,
  code TEXT, -- The hash of the code from the approval that made this choice. Only its tokens open the studio.
  PRIMARY KEY (user, client),
  FOREIGN KEY (workspace, user) REFERENCES member (workspace, user) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX agent_studio_member ON agent_studio (workspace, user);

-- A key for an agent that has no browser to sign in with. It opens /mcp and nothing else: worker/agent-keys.ts.
-- A row goes with its membership, and its hash with it. So a person who left and came back could register an old key again, by hand and after a new sign-in. We accept that: our page always makes a new key.
CREATE TABLE agent_key (
  hash TEXT PRIMARY KEY, -- SHA-256 of the key, in hex. We never store the key.
  workspace TEXT NOT NULL, -- The one studio that it reaches.
  user TEXT NOT NULL, -- The person who made it. It has the role that this person has in the studio now.
  prefix TEXT NOT NULL, -- The first 12 characters. The lists and the trail name the key by them.
  name TEXT NOT NULL,
  write INTEGER NOT NULL, -- 1: set up and read. 0: only read.
  created INTEGER NOT NULL,
  last_used INTEGER,
  ends INTEGER NOT NULL, -- When it stops. Stopping it sooner writes that moment here.
  UNIQUE (workspace, prefix),
  FOREIGN KEY (workspace, user) REFERENCES member (workspace, user) ON DELETE CASCADE -- Whoever leaves loses the keys for good.
) STRICT;
CREATE INDEX agent_key_user ON agent_key (user, workspace);

-- An offer to make somebody else the owner. One open offer for each studio. It goes when one of the two leaves.
CREATE TABLE handover (
  workspace TEXT PRIMARY KEY,
  receiver TEXT NOT NULL,
  maker TEXT, -- NULL: our desk made it, because the owner does not answer.
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  FOREIGN KEY (workspace, receiver) REFERENCES member (workspace, user) ON DELETE CASCADE,
  FOREIGN KEY (workspace, maker) REFERENCES member (workspace, user) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

-- A studio's key that fetches one file with everything in the studio, and does nothing else: worker/copies.ts.
CREATE TABLE copy_key (
  hash TEXT PRIMARY KEY, -- SHA-256 of the key, in hex. We never store the key.
  workspace TEXT NOT NULL REFERENCES workspace (id),
  prefix TEXT NOT NULL, -- The first 12 characters, so that people can tell two keys apart.
  created_by TEXT NOT NULL, -- The owner who made it. It works only while this person owns the studio.
  created INTEGER NOT NULL,
  last_used INTEGER,
  revoked INTEGER
) STRICT;
CREATE INDEX copy_key_workspace ON copy_key (workspace);

-- The clients of a studio at Google Play Games, for players who sign in inside a game: worker/play-games.ts.
-- Google gives the player's id only for a client secret, so we hold it. It is sealed, no page or tool gives it back, and it is in no backup.
CREATE TABLE play_games_client (
  workspace TEXT NOT NULL,
  client TEXT NOT NULL, -- The client ID. A public value.
  sealed TEXT NOT NULL, -- The client secret, sealed for this studio and this client: worker/public-keys.ts.
  created INTEGER NOT NULL,
  PRIMARY KEY (workspace, client)
) STRICT;

-- The apps of a studio at Steam, for players who sign in inside a game: worker/steam.ts.
-- Steam says who a player is only for a publisher key, so we hold it, as above: sealed, never given back, and in no backup.
CREATE TABLE steam_app (
  workspace TEXT NOT NULL,
  steam_app INTEGER NOT NULL, -- The App ID. A public value.
  sealed TEXT NOT NULL, -- The publisher key, sealed for this studio and this App ID: worker/public-keys.ts.
  app TEXT, -- The one app of ours whose scores go there. NULL is off. The app's object has the players: worker/app-object/steam.ts.
  deleted_from TEXT NOT NULL DEFAULT '0', -- The place in Valve's list of deleted accounts. A text, because it can be over 2^53.
  closing INTEGER, -- Set: the key was removed or the studio deleted, and it only still takes scores off Steam, until then at the latest. No sign-in uses it.
  created INTEGER NOT NULL,
  PRIMARY KEY (workspace, steam_app)
) STRICT;
CREATE UNIQUE INDEX steam_app_app ON steam_app (app) WHERE app IS NOT NULL;

-- The keys of a studio at Apple and Google, and the key of a web game for messages in browsers: worker/outside-keys.ts.
-- Apple and Google take a message, or answer about a purchase, only for the key of the developer, so we hold it: sealed, never given back, and in no backup.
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

-- Pictures: the logo of a studio and of an app, icons, banners and screenshots. The files are in R2, and this table has a row for each.
CREATE TABLE picture (
  id TEXT PRIMARY KEY, -- Random. The file in R2 is <workspace>/<id>.
  workspace TEXT NOT NULL REFERENCES workspace (id),
  app TEXT REFERENCES app (id), -- NULL: a picture of the studio itself.
  kind TEXT NOT NULL, -- No CHECK: SQLite cannot change one. worker/pictures.ts holds the list.
  type TEXT NOT NULL, -- What the first bytes of the file said.
  bytes INTEGER NOT NULL,
  made_by TEXT NOT NULL, -- The id of a person. It stays when they go, as `created_by` of a key does.
  created INTEGER NOT NULL,
  unused INTEGER -- For an icon or a banner: since when no setup names it. It then stays 31 days, because a restore can bring its setup back. NULL: one does. 0: it is on its way out. A logo has NULL.
) STRICT;
CREATE INDEX picture_workspace ON picture (workspace);
CREATE INDEX picture_app ON picture (app);

-- The profile of an app: one standard form for every app, private until its developer asks for a public page. worker/profile.ts has the rules.
CREATE TABLE profile (
  app TEXT PRIMARY KEY REFERENCES app (id),
  words TEXT NOT NULL, -- JSON, as `profile` in worker/schemas.ts writes it.
  screenshots TEXT NOT NULL DEFAULT '[]', -- JSON: { id, shape, alt } for each, in their order. The id is one of `picture`.
  created INTEGER NOT NULL,
  changed INTEGER NOT NULL
) STRICT;

-- The directory: one listing for each live app that asks for a public page. worker/directory.ts has the rules. A developer's own words, no player data.
CREATE TABLE listing (
  app TEXT PRIMARY KEY REFERENCES app (id),
  slug TEXT NOT NULL UNIQUE, -- The address of its page. It stays once the owner said yes.
  -- Both follow the profile.
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'waiting', 'shown', 'refused', 'down')),
  reason TEXT, -- Why the owner said no.
  shown_url TEXT, -- The site that the owner said yes to. NULL while nothing is shown.
  since INTEGER, -- The first yes. The newest stands first.
  proved INTEGER, -- When the site of `url` last showed our code. NULL until it did.
  how TEXT CHECK (how IN ('dns', 'file')),
  checked INTEGER NOT NULL DEFAULT 0, -- When the weekly check last got an answer.
  misses INTEGER NOT NULL DEFAULT 0,
  reports TEXT NOT NULL DEFAULT '{}', -- A count for each reason, and nothing about who sent it.
  created INTEGER NOT NULL,
  changed INTEGER NOT NULL, -- Moves with the profile. The owner's yes names the one that was read.
  shown_profile TEXT, -- JSON: the whole profile with its pictures, as the owner said yes to it: the only words that everybody sees. NULL while nothing is shown.
  pictures_confirmed INTEGER -- When the developer said that they may use the pictures.
) STRICT;

-- The owner's desk: settings, errors by cause, runs of jobs, alerts that were sent, and what the owner did. Ids and counts only, never an email address or a player's id.
CREATE TABLE ops_setting (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE ops_error (
  cause TEXT PRIMARY KEY, -- A short hash of the place, the name and the message, so that one cause has one row.
  place TEXT NOT NULL, -- The event name and the route pattern, the tool or the job.
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  app TEXT, -- The app of the last time, when there was one.
  first INTEGER NOT NULL,
  last INTEGER NOT NULL,
  before INTEGER, -- The time before `last`. With it we know the third one in an hour.
  times INTEGER NOT NULL,
  solved INTEGER, -- Empty while it is open. The same cause again opens it.
  again INTEGER NOT NULL DEFAULT 0, -- How often it came back after it was solved.
  muted INTEGER, -- Until when it sends no mail.
  version TEXT -- The version of the copy at the last time.
) STRICT;
CREATE INDEX ops_error_last ON ops_error (last);

-- How many failures each hour had, so that the desk can show a rise, and the days.
CREATE TABLE ops_error_hour (
  hour TEXT PRIMARY KEY, -- In UTC, such as 2026-12-25T13.
  times INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE ops_alert (
  cause TEXT PRIMARY KEY, -- One alert for one cause in some hours.
  sent INTEGER NOT NULL, -- When it was claimed.
  kind TEXT, -- Which setting for alerts it follows. Empty for a limit that another one covers.
  waits TEXT, -- Its words, while it waits for the summary of the day or for the next mail about limits. One about a limit has them from its claim until its mail went out.
  waiting INTEGER -- Since when.
) STRICT, WITHOUT ROWID;

CREATE TABLE job_run (
  id INTEGER PRIMARY KEY,
  job TEXT NOT NULL,
  started INTEGER NOT NULL,
  ended INTEGER, -- Empty when the run was cut off.
  ok INTEGER,
  note TEXT
) STRICT;
CREATE INDEX job_run_job ON job_run (job, started);

CREATE TABLE ops_audit (
  id INTEGER PRIMARY KEY,
  what TEXT NOT NULL,
  target TEXT, -- The id of an app, a workspace or a person.
  detail TEXT, -- Old and new value, such as "state shown to down".
  time INTEGER NOT NULL
) STRICT;

-- Who got which mail about the end of the service, so that nobody gets one twice: worker/ending.ts. The last day itself is the row `last_day` of ops_setting, such as '2027-03-31' in UTC.
CREATE TABLE ending_mail (
  user TEXT PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  last_day TEXT NOT NULL, -- The day that the last mail named. Empty: it said that the service goes on.
  step INTEGER, -- The last warning that this day needs no more: 30, 7 or 1 days before. NULL: none yet.
  told INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
