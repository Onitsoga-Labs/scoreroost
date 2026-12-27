/** The program on the page about the file of a studio. test/copies.test.ts runs this text, as it stands, on a real file. */
export const LOADER = `// Puts the file of a studio into a new SQLite database. Needs Node 24 or later, and nothing else.
//   node load.mjs export.ndjson players.db
import { createReadStream } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const [file, to] = process.argv.slice(2);
const db = new DatabaseSync(to);
// One transaction: when something is wrong, the database stays empty.
db.exec(\`BEGIN;
  CREATE TABLE apps (id TEXT PRIMARY KEY, name TEXT, test_of TEXT);
  CREATE TABLE boards (app TEXT, key TEXT, title TEXT, data TEXT, PRIMARY KEY (app, key));
  CREATE TABLE players (app TEXT, id TEXT, handle TEXT, name TEXT, data TEXT, PRIMARY KEY (app, id));
  CREATE TABLE scores (app TEXT, player TEXT, board TEXT, period TEXT, segment TEXT, score INTEGER, tiebreak INTEGER, occurred_at TEXT);
  CREATE TABLE passkeys (app TEXT, player TEXT, id TEXT, domain TEXT, public_key TEXT, user_handle TEXT, created_at TEXT);
  CREATE TABLE lines (app TEXT, kind TEXT, data TEXT);\`);
const add = {
  app: db.prepare("INSERT INTO apps VALUES (?, ?, ?)"),
  board: db.prepare("INSERT INTO boards VALUES (?, ?, ?, ?)"),
  player: db.prepare("INSERT INTO players VALUES (?, ?, ?, ?, ?)"),
  score: db.prepare("INSERT INTO scores VALUES (?, ?, ?, ?, ?, ?, ?, ?)"),
  passkey: db.prepare("INSERT INTO passkeys VALUES (?, ?, ?, ?, ?, ?, ?)"),
  line: db.prepare("INSERT INTO lines VALUES (?, ?, ?)"),
};

async function* linesOf(path) {
  let rest = "";
  for await (const part of createReadStream(path, "utf8")) {
    const lines = (rest + part).split("\\n");
    rest = lines.pop();
    yield* lines;
  }
  if (rest) yield rest;
}

const seen = { apps: 0, players: 0, lines: 0 };
let app = null;
let complete;
for await (const text of linesOf(file)) {
  const line = JSON.parse(text);
  const kind = Object.keys(line)[0];
  const value = line[kind];
  if (complete) throw new Error("There is a line after the last one.");
  if (kind === "incomplete") throw new Error(\`These apps are not whole in the file: \${value.apps.join(", ")}\`);
  if (kind === "complete") {
    complete = value;
    continue;
  }
  if (seen.lines++ === 0 && value.format !== 1) throw new Error("This program reads format 1.");

  if (kind === "app") {
    seen.apps++;
    app = value.id;
    add.app.run(app, value.name, value.test_of);
  } else if (kind === "board") {
    add.board.run(app, value.key, value.title, JSON.stringify(value));
  } else if (kind === "player") {
    seen.players++;
    const { handle, name = null, entries, passkeys = [], ...more } = line;
    add.player.run(app, value, handle, name, JSON.stringify(more));
    for (const e of entries) add.score.run(app, value, e.board, e.period, e.segment, e.score, e.tiebreak, e.occurred_at);
    for (const p of passkeys) add.passkey.run(app, value, p.id, p.domain, p.key, p.handle ?? handle, p.created_at);
  } else {
    add.line.run(app, kind, text);
  }
}
for (const what of ["apps", "players", "lines"]) {
  if (complete?.[what] !== seen[what]) throw new Error("The file is not complete. Fetch it again.");
}
db.exec("COMMIT");
console.log(\`\${seen.players} players of \${seen.apps} apps are in \${to}.\`);
`;
