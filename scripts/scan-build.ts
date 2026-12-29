/**
 * Looks in the built app (dist/client) or website (dist/site) for a secret, and for what gives away how ScoreRoost works inside. Run it after the build.
 * A finding names the rule, the file, the line and the word that matched, never a secret.
 *
 *   bun scripts/scan-build.ts [dist/site]
 */
import { APP_TABLES, D1_TABLES } from "../worker/end-dates"; // test/person.test.ts holds these equal to migrations/ and to the app's object.
import { scanSecrets } from "./secret-scan";

// "public key" is a word of the API and the docs.
const tables = [...new Set([...Object.keys(APP_TABLES), ...Object.keys(D1_TABLES)])].filter((name) => name !== "public_key");
// A name with "_" or a capital is ours wherever it stands. The others are plain words ("player", "board", "user"), so only SQL counts.
const special = tables.filter((name) => /[_A-Z]/.test(name));
const plain = tables.filter((name) => !/[_A-Z]/.test(name));

/** The settings of a wrangler.jsonc, without its notes and without a comma that nothing follows. */
export const readJsonc = (text: string) => JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, "$1").replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, "$1"));

/** The names of bindings, classes, settings and secrets in the text of wrangler.app.jsonc, and the ids of our account and database. Not the names of the buckets: the page about an own copy says them. */
export function namesOf(jsonc: string): string[] {
  const config = readJsonc(jsonc);
  const bindings = [config.assets, ...config.d1_databases, ...config.durable_objects.bindings, ...config.r2_buckets].map((b) => b.binding ?? b.name);
  return [
    config.account_id,
    ...config.d1_databases.map((database: { database_id: string }) => database.database_id),
    ...bindings,
    ...config.ratelimits.map((limit: { name: string }) => limit.name),
    ...config.durable_objects.bindings.map((object: { class_name: string }) => object.class_name),
    ...Object.keys(config.exports),
    ...Object.keys(config.vars),
    ...config.secrets.required,
    ...config.send_email.map((mail: { name: string }) => mail.name),
  ].filter(Boolean); // The public copy has no account id.
}

/** What may stay, one match at a time. Each needs its reason. */
const ALLOWED: { file: RegExp; word: string; why: string }[] = [
  { file: /\/docs\/(webhooks|module-rooms)\.(html|md)$/, word: "DB", why: "The developer's own database in the example of a webhook receiver (env.DB)." },
  { file: /\/docs\/(your-own-copy\.(html|md)|search\.json)$/, word: "PLAYER_HASH_KEY", why: "Whoever runs a copy must know which line of their own file never changes." },
  { file: /\/docs\/(your-own-copy\.(html|md)|search\.json)$/, word: "PLAYER_SECRET_KEY", why: "And which line they change after a leak." },
  { file: /\/docs\/your-data\.(html|md)$/, word: "PLAYER_HASH_KEY", why: "And which line they keep with their export, to know their signed-in players again on another server." },
  ...["code_batch", "news_taken", "source_day"].map((word) => ({ file: /\/docs\/(your-data\.(html|md)|search\.json)$/, word, why: "Some kinds of line in a file of a studio have the name of their table, and whoever reads the file needs it." })),
  { file: /\/docs\/(cost\.(html|md)|search\.json)$/, word: "Durable Objects", why: "Whoever runs a copy finds this name on the bill and beside the second spending limit." },
  ...["OPS_ROOT_EMAIL", "SIGN_IN"].map((word) => ({ file: /\/docs\/(your-own-copy\.(html|md)|search\.json)$/, word, why: "Whoever has a copy from the deploy button writes this one at Cloudflare or in wrangler.jsonc." })),
  { file: /./, word: "stand_in", why: "The API has a field and a webhook with the name of this table." },
  { file: /./, word: "module_room", why: "What our pages call a kind of module room in the list of changes, and the opening of one among the calls. The setup says module_rooms." },
];

/** Cloudflare reads these two as settings and never serves them. */
const NOT_SERVED = /^dist\/\w+\/_(headers|redirects)$/;

export function scanBuild(file: string, text: string, names: string[] = []): string[] {
  const rules: [kind: string, match: RegExp][] = [
    ["table name", new RegExp(`\\b(?:${special.join("|")})\\b`, "gi")],
    // In capitals only, as we write SQL: "from board to board" is English.
    ["table name in SQL", new RegExp(`\\b(?:FROM|INTO|UPDATE|JOIN|TABLE(?:\\s+IF NOT EXISTS)?)\\s+["\`]?(?:${plain.join("|")})\\b`, "g")],
    ["file of ours", /\b(?:worker|src|site|scripts|test|migrations)\/[\w/-]+\.(?:tsx?|css|sql|mjs)\b/g],
    ["source map", /sourceMappingURL/g],
    ["how it works inside", /durable objects?/gi],
  ];
  if (names.length) rules.push(["name of ours", new RegExp(`\\b(?:${names.join("|").replaceAll(".", "\\.")})\\b`, "g")]);
  const found = [...(file.endsWith(".map") ? [`${file}  source map`] : []), ...scanSecrets(file, text.replaceAll("secret-scan:allow", ""))]; // The mark is for our own files. Here nothing may pass.
  text.split("\n").forEach((line, i) => {
    for (const [kind, match] of rules)
      for (const word of new Set(line.match(match)))
        if (!ALLOWED.some((allow) => allow.word === word && allow.file.test(file))) found.push(`${file}:${i + 1}  ${kind}: ${word}`);
  });
  return found;
}

if (import.meta.main) {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const names = namesOf(readFileSync("wrangler.app.jsonc", "utf8"));
  const folder = process.argv[2] ?? "dist/client";
  const files = (readdirSync(folder, { recursive: true }) as string[]).map((f) => `${folder}/${f}`).filter((f) => statSync(f).isFile() && !NOT_SERVED.test(f));
  // Fonts and pictures are not text, but their names still count.
  const hits = files.flatMap((f) => scanBuild(f, /\.(woff2?|png|jpe?g|webp|ico)$/.test(f) ? "" : readFileSync(f, "utf8"), names));
  console.log(hits.length ? hits.join("\n") : `Nothing inside shows in ${files.length} built files.`);
  if (hits.length || !files.length) process.exit(1);
}
