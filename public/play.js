/*
 * The page where players sign in. It shows one screen at a time and makes the public calls that a game makes.
 * Google and Apple send the browser away, so one entry waits in this tab until it is back. It never holds an address, a code or a secret.
 * The player's secret stays in memory, and what comes from outside is only ever written as text.
 */
const KEPT = "play";
const $ = (id) => document.getElementById(id);

let page; // What the server says of the app. It is not there on a closed page.
let game = {}; // `challenge`, `state` and `back`, from the game that opened the page. `show`: the game has no way back and wants a code to type.
let screen; // The one that shows.
let busy = false;
let secret = null; // Of the player who signed in.
let prove; // For a deletion without a secret: makes the proof when the player has pressed.
let ways = []; // With what this player signs in, as far as we were told.
let email; // The address that was typed. For the calls, and nowhere else.
let ends = 0; // When the code behind the button back ends.
let ticking;
let elsewhere; // Where the way on is, when the page of the game could not be loaded.

/* ---- Words ---- */

const word = (name, more = {}) => Object.entries(more).reduce((text, [what, value]) => text.replaceAll(`{${what}}`, () => value), page.said[name] ?? page.said.failed);
/** The word for each reason of a call. Another one is `failed`. */
const WHY = {
  slow_down: "too_many", over_budget: "rest", closed_for_now: "closed", suspended: "closed", service_ended: "over", page_off: "page_off",
  no_new_players: "full", games_share_used: "full", mail_full: "mail_full", no_mail: "mail_off", throwaway_address: "throwaway", bad_email: "bad_address",
  wrong_code: "wrong_code", wrong_move_code: "wrong_game_code", wrong_nonce: "too_slow", wrong_puzzle: "too_slow", wrong_sign_in: "provider_no", sign_in_unavailable: "provider_no",
  wrong_client_id: "way_off", sign_in_not_set_up: "way_off", sign_in_on_server: "way_off", not_for_children: "way_off", wrong_return: "wrong_back", bad_player_secret: "signed_out",
  player_name_taken: "name_taken", name_stopped: "name_off", names_off: "name_off", player_names_closed: "name_off", sign_in_first: "name_off", player_restricted: "name_off",
};
const clock = (at) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
const day = (at) => new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(new Date(at));
function wordsOf({ error, why, wait, next_change_at: next }) {
  if (error === "bad_name") return word(`name_${why}`);
  if (error === "name_too_soon") return next ? word("name_soon", { date: day(next) }) : word("name_off");
  return word(WHY[error] ?? error, { time: clock(Date.now() + (wait || 60) * 1000) });
}

/* ---- Screens ---- */

const FIELDS = { first: "made", email: "address", mailed: "code", typed: "typed-code", name: "nickname" };
const fieldOf = (name) => $(FIELDS[name]) ?? (name === "first" ? $("only") : null);

/** Shows one screen. The keyboard goes to its field, or a screen reader to its heading. `quiet`: the page has only just come. */
function show(name, quiet = false) {
  if (screen) {
    $(screen).hidden = true;
    say(screen, "");
  }
  screen = name;
  $(name).hidden = false;
  document.title = $(`${name}-title`).textContent;
  if (!quiet) (fieldOf(name) ?? $(`${name}-title`)).focus();
}
function say(name, text) {
  const at = $(`${name}-wrong`);
  if (at) at.textContent = text;
  const field = fieldOf(name);
  if (field) text ? field.setAttribute("aria-invalid", "true") : field.removeAttribute("aria-invalid");
}
/** Something did not work. It stands where the player is, and what they typed stays. */
function tell(problem) {
  const { error } = problem;
  if (error === "bad_player_secret") secret = null;
  // A code that is wrong is found only at the end of a deletion.
  if (error === "wrong_code" && screen === "sure") show("mailed");
  if (error === "bad_player_secret" || (error === "wrong_nonce" && screen === "sure") || !$(`${screen}-wrong`)) return fail(wordsOf(problem));
  say(screen, wordsOf(problem));
  fieldOf(screen)?.focus();
}
function fail(text) {
  show("failed");
  $("failed-wrong").textContent = text;
  $("retry").hidden = !(page.key || elsewhere) || !!secret;
  $("to-account").hidden = !secret;
}

/* ---- Calls ---- */

async function call(path, body, method = "POST") {
  let res;
  try {
    res = await fetch(`/v1/public/${page.key}/${path}`, {
      method,
      headers: { ...(body && { "Content-Type": "application/json" }), ...(secret && { Authorization: `Bearer ${secret}` }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw { error: "no_net" };
  }
  const said = await res.json().catch(() => ({}));
  if (!res.ok) throw { ...said, error: said.error ?? "failed", wait: Number(res.headers.get("Retry-After")) };
  return said;
}
/** The same, where a value of the wrong form means that the player typed something wrong. */
const typed = (work, error) => work.catch((problem) => { throw problem.error === "bad_request" ? { error } : problem; });
const forWhat = () => (page.gone ? { for: "delete" } : {});
const start = (provider) => call("sign-in/start", { provider, ...forWhat() });

/** The work that asking for a code costs, so that a script cannot flood an inbox. It tries numbers until enough of them fit. */
async function solve(puzzle, address, bits, onPart) {
  const bytes = (text) => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey("raw", bytes(`${puzzle} ${address}`), "PBKDF2", false, ["deriveBits"]);
  const zerosOf = async (guess) => Math.clz32(new DataView(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(String(guess)), iterations: 1000 }, key, 32)).getUint32(0));
  const found = [];
  for (let from = 0; found.length < 8; from += 32) {
    const zeros = await Promise.all(Array.from({ length: 32 }, (_, i) => zerosOf(from + i)));
    zeros.forEach((n, i) => n >= bits && found.push(from + i));
    onPart(Math.min(8, found.length));
  }
  return found.slice(0, 8);
}

/* ---- Google and Apple ---- */

/** The page of the provider that sends the answer after `#`, which no server sees. The nonce is ours, and `state` belongs to this tab. */
const DOORS = {
  google: ["https://accounts.google.com/o/oauth2/v2/auth", { response_type: "id_token", scope: "openid email", prompt: "select_account" }],
  apple: ["https://appleid.apple.com/auth/authorize", { response_type: "code id_token" }],
};
async function leaveFor(way) {
  const { nonce } = await start(way);
  const state = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\W/g, "_");
  sessionStorage.setItem(KEPT, JSON.stringify({ key: page.key, gone: page.gone, way, nonce, state, game }));
  const [door, more] = DOORS[way];
  location.assign(`${door}?${new URLSearchParams({ ...more, response_mode: "fragment", client_id: page.ways[way], redirect_uri: `${location.origin}/play/back`, nonce, state })}`);
  await new Promise((done) => addEventListener("pageshow", done, { once: true })); // Busy until the page is gone, or until Back shows it again.
  sessionStorage.removeItem(KEPT);
}

/** Back from Google or Apple. The entry is gone before anything is looked at, so each answer counts once. */
async function comeBack(answer) {
  const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
  sessionStorage.removeItem(KEPT);
  if (!kept) return fail(word("nothing_open"));
  game = kept.game;
  const at = `/play/${kept.key}${kept.gone ? "/delete" : ""}`;
  // The page of the game takes the place of this one, with its look and its words.
  let next;
  try {
    next = new DOMParser().parseFromString(await (await fetch(at)).text(), "text/html");
  } catch {
    elsewhere = `${at}${hashOf(game)}`;
    return fail(word("no_net"));
  }
  $("theme").href = next.getElementById("theme").getAttribute("href");
  document.documentElement.lang = next.documentElement.lang;
  document.documentElement.dir = next.documentElement.dir;
  document.title = next.title;
  document.body.replaceWith(next.body);
  history.replaceState(null, "", `${at}${hashOf(game)}`);
  screen = undefined;
  if (!read()) return;
  if (answer.get("state") !== kept.state) return fail(word("not_ours"));
  const no = answer.get("error");
  if (no) return fail(word(["access_denied", "user_cancelled_authorize"].includes(no) ? "stopped" : "provider_no"));
  const token = answer.get("id_token");
  if (!token) return fail(word("provider_no"));
  show("wait", true);
  ways = [kept.way];
  await enter({ provider: kept.way, nonce: kept.nonce, token });
}
const hashOf = (sent) => (Object.keys(sent).length ? `#${new URLSearchParams(sent)}` : "");

/* ---- Signed in ---- */

/** A proof of who the player is: it signs them in, or waits for the last press of a deletion. */
async function enter(proof) {
  if (!page.gone) return signedIn(await call("sign-in", proof));
  prove = async () => proof;
  show("sure");
}
async function signedIn(said, next = finish) {
  secret = said.secret;
  show("wait", true);
  if (said.sign_ins) ways = said.sign_ins.map(({ provider }) => provider);
  email = undefined;
  if (page.gone) return show("sure");
  const now = await call("player/name", undefined, "GET").catch(() => null); // The sign-in is what counts.
  if (!now || now.name !== null || now.waiting_name !== null || !now.can_change) return next();
  afterName = next;
  askName(now);
}
let afterName;
function askName({ name, refused_name: refused }) {
  $("nickname").value = name ?? "";
  $("free").hidden = true;
  show("name");
  if (refused) say("name", word("account_refused", { name: refused }));
}

/** The way back to the game, or a code to type there. When no game waits for an answer, the account. */
async function finish() {
  if (!game.back) return Object.keys(game).length ? showCode() : account();
  show("wait", true);
  let said;
  try {
    said = await call("move-code", { back: game.back, challenge: game.challenge });
  } catch (problem) {
    if (problem.error === "bad_request") throw { error: "wrong_return" }; // Also without a challenge.
    throw problem;
  }
  ends = Date.now() + 10 * 60_000; // As long as KINDS.back in move.ts, by this device's clock, which can be wrong.
  // The server has this address in the game's own list, letter by letter. What is in it stays as it is.
  $("go").href = `${game.back}${game.back.includes("?") ? "&" : "?"}${new URLSearchParams({ code: said.code, ...(game.state && { state: game.state }) })}`;
  const to = new URL(game.back);
  $("go-word").textContent = word("back_to", { place: to.protocol === "https:" ? to.host : word(to.protocol === "http:" ? "place_computer" : "place_app") });
  show("done");
}
async function showCode() {
  const { code, expires_at: until } = await call("move-code", {});
  $("shown").textContent = code;
  $("until").textContent = word("show_until", { time: clock(Date.parse(until)) });
  show("show");
}

const NAMES = { google: "Google", apple: "Apple", game_center: "Game Center", play_games: "Google Play Games", steam: "Steam" };
async function account() {
  const now = await call("player/name", undefined, "GET");
  const { name, label, waiting_name: waits, refused_name: refused, can_change: can, next_change_at: next } = now;
  $("called").textContent = [
    name !== null ? word("account_name", { name: label ?? name }) : can && !waits ? word("account_no_name") : "",
    waits ? word("account_waits", { name: waits }) : "",
    refused ? word("account_refused", { name: refused }) : "",
    next ? word("name_soon", { date: day(next) }) : "",
  ].filter(Boolean).join(" ");
  $("rename").hidden = !can;
  $("signs").hidden = !ways.length;
  $("sign-names").textContent = ways.map((way) => NAMES[way] ?? page.said.way_email).join(", ");
  show("account");
}

/* ---- A code by email ---- */

async function sendCode() {
  $("part").value = 0;
  $("parts").hidden = false;
  try {
    const { nonce, puzzle, bits } = await start("email");
    const guesses = await solve(puzzle, email, bits, (done) => ($("part").value = done));
    await typed(call("sign-in/code", { email, nonce, puzzle, guesses, ...forWhat() }), "bad_email");
    $("sent").textContent = word(page.gone ? "code_sent_delete" : "code_sent");
  } catch (problem) {
    if (problem.error !== "mail_full") throw problem;
    $("sent").textContent = wordsOf(problem); // Somebody who has played before still gets one.
  } finally {
    $("parts").hidden = true;
  }
  waitToSend();
}
function waitToSend() {
  const from = Date.now();
  clearInterval(ticking);
  const tick = () => {
    const left = 60 - Math.floor((Date.now() - from) / 1000);
    $("again").disabled = left > 0;
    $("again-word").textContent = left > 0 ? word("code_wait", { seconds: left }) : page.said.code_again;
    if (left <= 0) clearInterval(ticking);
  };
  ticking = setInterval(tick, 1000);
  tick();
}
/** The code lives longer than a nonce, so each try gets a new one. */
const mailed = async (code) => ({ provider: "email", nonce: (await start("email")).nonce, token: { email, code } });

/* ---- What a press does ---- */

const valueOf = (id) => $(id).value.trim();
async function fromGame(id) {
  ways = [];
  await signedIn(await typed(call("moves", { code: valueOf(id) }), "wrong_move_code"), account);
}
const DO = {
  start: () => (elsewhere ? location.assign(elsewhere) : begin()),
  first: () => show("first"),
  google: () => leaveFor("google"),
  apple: () => leaveFor("apple"),
  email: () => show("email"),
  typed: () => show("typed"),
  "enter-typed": () => fromGame("typed-code"),
  "enter-only": () => fromGame("only"),
  async made() {
    const name = valueOf("made");
    if (!/^[\w-]{1,32}$/.test(name)) throw { error: "bad_test_name" };
    ways = [];
    await enter({ provider: "email", nonce: (await start("email")).nonce, token: `test:${name}` });
  },
  async send() {
    email = valueOf("address").toLowerCase();
    if (!email || !$("address").checkValidity()) throw { error: "bad_email" };
    await sendCode();
    $("code").value = "";
    show("mailed");
  },
  again: () => sendCode(),
  async enter() {
    const code = valueOf("code");
    if (!code) throw { error: "wrong_code" };
    ways = ["email"];
    if (!page.gone) return signedIn(await typed(call("sign-in", await mailed(code)), "wrong_code"));
    prove = () => mailed(code);
    show("sure");
  },
  async save() {
    try {
      await typed(call("player/name", { name: valueOf("nickname") }, "PUT"), "failed");
    } catch (problem) {
      const free = problem.suggestions ?? [];
      $("free").hidden = !free.length;
      $("free-names").replaceChildren(
        ...free.map((name) => {
          const one = document.createElement("button");
          one.type = "button";
          one.dir = "auto";
          one.dataset.do = "suggest";
          one.textContent = name;
          return one;
        }),
      );
      throw problem;
    }
    await afterName();
  },
  suggest(pressed) {
    $("nickname").value = pressed.textContent;
    say("name", "");
    $("nickname").focus();
  },
  skip: () => afterName(),
  async rename() {
    afterName = account;
    askName(await call("player/name", undefined, "GET"));
  },
  go: () => finish(),
  account,
  code: () => showCode(),
  leave: () => show("sure"),
  keep: () => (secret && !page.gone ? account() : begin()),
  async delete() {
    if (secret) await call("player", undefined, "DELETE");
    else await typed(call("sign-in/delete", await prove()), "wrong_code");
    secret = null;
    prove = undefined;
    $("apple-too").hidden = ways.length > 0 && !ways.includes("apple"); // After a code from the game we do not know.
    ways = [];
    show("deleted");
  },
};

/** One press at a time. What it was for keeps its place, and says that it works. */
async function act(does, pressed) {
  if (busy) return;
  busy = true;
  pressed?.setAttribute("aria-busy", "true");
  say(screen, "");
  try {
    await DO[does](pressed);
  } catch (problem) {
    if (!problem?.error) console.error(problem?.name); // A fault of ours. The name of it holds nothing of the player.
    tell(problem?.error ? problem : { error: "failed" });
  } finally {
    busy = false;
    pressed?.removeAttribute("aria-busy");
  }
}
document.addEventListener("click", (event) => {
  const pressed = event.target.closest("[data-do]");
  if (!pressed || pressed.tagName === "FORM") return;
  // The link back works by itself while its code does.
  if (pressed.dataset.do === "go" && Date.now() < ends - 5000) return;
  event.preventDefault();
  void act(pressed.dataset.do, pressed);
});
document.addEventListener("submit", (event) => {
  event.preventDefault();
  void act(event.target.dataset.do, event.submitter);
});

/* ---- The start ---- */

function read() {
  const said = $("play").dataset.play;
  page = said && JSON.parse(said);
  return !!page;
}
function begin(quiet = false) {
  secret = null;
  prove = undefined;
  ways = [];
  show("first", quiet);
}

if (read()) {
  const sent = new URLSearchParams(location.hash.slice(1));
  if (location.pathname === "/play/back") {
    history.replaceState(null, "", location.pathname); // Before anything else: the answer is in no address and no history.
    show("wait", true);
    comeBack(sent).catch(tell);
  } else {
    sessionStorage.removeItem(KEPT); // Of a trip that came to nothing.
    for (const name of ["challenge", "state", "back", "show"]) if (sent.has(name)) game[name] = sent.get(name);
    begin(true);
    addEventListener("hashchange", () => location.reload()); // The game opened the page again in this tab.
  }
}
