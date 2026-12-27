# ScoreRoost

Leaderboards, streaks, achievements, quests, currencies, items, teams, weekly leagues, tournaments, small live matches and messages to players, for games and apps. You run it yourself, in your own Cloudflare account.

Your server sends one event for each result, and reads a player's place over HTTPS. A game without a server can send its own scores.

Every feature is in this repo. No key turns a game feature on or off. A license key only takes our name off.

**This is 0.3.0, an early version.** Its tests run on Cloudflare's local runtime. The deploy button and the setup command have not run against a real Cloudflare account yet, so start with a test game. No push, store purchase or live match has been tried on a real phone or store either. If something stops, please open an issue.

## Put it into your account

You need a Cloudflare account with R2 turned on. Cloudflare may bill you for what your copy uses.

The copy also gets a binding to Workers AI. It sends nothing there until somebody turns on an AI check.

Push to phones and Macs needs keys from your own Apple and Google accounts, and checks of Google Play purchases need a key from Google. All of this is off until you set it up.

### With the button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Onitsoga-Labs/scoreroost)

Cloudflare puts the code into a repo of yours, makes the database and the buckets, and deploys. Type your email address, and make up a setup password of 12 characters or more. When the build is done, its log names the address of your copy. Sign in there with both values. The password works once.

The page `/docs/your-own-copy` of your copy says how to let other people in, how to add a domain and how to get new versions.

### With a terminal

You also need [Bun](https://bun.sh), Node.js 22.19 or later and Git on your computer. Get the code with Git, because `bun run update` needs that later:

```sh
git clone https://github.com/Onitsoga-Labs/scoreroost.git scoreroost
cd scoreroost
bun install
bunx wrangler login
bun run setup
```

The setup asks a few questions, and makes a Worker, a database and two buckets. You choose how people sign in: with Cloudflare's login, or with a code from ScoreRoost. Cloudflare's login adds an application in Zero Trust, and the one-time PIN if you say yes to it. At the end you see the address of your copy, and sign in there. If it stops, the last line says what to do. Run it again, and it goes on from there.

Later, `bun run update` gets the new code and deploys it. Your copy has all the docs at `/docs`. The page `/docs/your-own-copy` also says what to keep safe.

## Connect your coding agent

Put the address of your copy in place of `scoreroost.example`:

```sh
claude mcp add --transport http scoreroost https://scoreroost.example/mcp
claude mcp login scoreroost
```

On the page that opens, pick what the agent may do. "Set up and read" is enough for a game. "Manage everything" adds your settings, spending limits, news and push.

Then ask your agent: "Add a leaderboard to my game with ScoreRoost." The page `/docs/mcp` of your copy has Codex, Cursor, VS Code and Gemini CLI.

## Or call the API

Make a full secret key in the app. It stays on your server.

```sh
export SCOREROOST_URL=https://scoreroost.example
read -rs SCOREROOST_KEY && export SCOREROOST_KEY
```

Make the board that the examples use:

```sh
curl $SCOREROOST_URL/v1/boards \
  -H "Authorization: Bearer $SCOREROOST_KEY" \
  -H "Content-Type: application/json" \
  -d '{"boards":[{"key":"high-score","title":"High score","mode":"best"}]}'
```

Send a result, then read the board. Both examples need Node.js and nothing else.

```sh
node examples/send-result.mjs
node examples/read-board.mjs
```

## License

The source is available under the [Business Source License 1.1](LICENSE), with our own terms at its top that let most studios use it for free.

- **Your whole studio earned less than $100,000 in the last 12 months:** you use it for free, also in games that you sell. So do schools and registered charities, for their own educational or charitable work.
- **It earned $100,000 or more:** you need a commercial license. [Tell us what you build](https://scoreroost.com/docs/license#buy), and we answer by email with a price.
- **Trying it out and building with it is free for everybody.** A studio that earned $100,000 or more needs a commercial license once it uses it in production, such as in a game that real players use.
- The free use in production does not cover selling ScoreRoost itself, or hosting it for others.
- You may set up a copy for a client, in the client's own account. If your company sells that as a service and earned $100,000 or more, or if you offer an automatic install on servers or accounts that you provide, [ask us first](https://scoreroost.com/docs/license#buy).
- In production, our name stays on frames, score cards and board pages. The commercial license brings a key that takes it off.
- When a license ends, nothing stops working. If your studio still earns $100,000 or more, renew within 30 days to keep using it in production.
- Each version becomes free software under the GPL four years after it came out.

The license files decide, not this summary. The files in `examples/` are under the [MIT License](examples/LICENSE). Fonts, icons and other work that we did not make keep their own terms: [THIRD-PARTY.md](THIRD-PARTY.md).

## Work on the code

Make the secrets and the database of your machine once. The first command replaces the file `.dev.vars`:

```sh
printf 'PLAYER_HASH_KEY=%s\nPLAYER_SECRET_KEY=%s\nBETTER_AUTH_SECRET=%s\nOPS_ROOT_EMAIL=you@example.com\nMAIL_FROM=scoreroost@example.com\nSIGN_IN=codes\nAUTH_ORIGIN=http://127.0.0.1:45599\nMCP_URL=http://127.0.0.1:45599/mcp\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .dev.vars
bunx wrangler d1 migrations apply DB --local
bun run dev
```

It opens on http://127.0.0.1:45599. Sign in with `you@example.com`. No email leaves your machine: the terminal names the file that holds the code.

Before you change something for good, run the types, the build and the tests:

```sh
bun run check
```

## Not made by Cloudflare

Cloudflare® and its logo are trademarks of Cloudflare, Inc. ScoreRoost is not made or endorsed by Cloudflare.

## Security

Tell us about a security problem in private: [SECURITY.md](SECURITY.md).
