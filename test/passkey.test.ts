import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { mergePlayers } from "../worker/app-object/merge";
import { MOST_PASSKEYS, passkeyOptions, removePasskey, savePasskey, signInOptions, usePasskey } from "../worker/app-object/passkey";
import { copyOf } from "../worker/app-object/person";
import { startRun } from "../worker/app-object/run";
import { countEvent } from "../worker/app-object/score";
import { DAY, type Store } from "../worker/app-object/store";
import { type Actor, createApp } from "../worker/apps";
import { board, newPasskey, passkeyAnswer, passkeySite } from "../worker/schemas";
import { authenticator } from "./authenticator";
import { madeStudio, secretFor } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const MINUTE = 60_000;
const LOTS = room(1e9);
const SITE = { site: "https://game.example" };

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => run(store));
let events = 0;
const play = (store: Store, player: string, guest?: boolean) => countEvent(store, { player, key: `e${events++}`, at: NOW, guest, scores: [{ board: "b", score: 5 }] }, LOTS, NOW);
const start = (store: Store, ...players: string[]) => {
  saveBoards(store, [board.parse({ key: "b", title: "B", mode: "best" })], false, NOW);
  for (const player of players) play(store, player, true);
};
const row = (store: Store, id: string) => store.all<{ number: number; guest: number; handle: string }>("SELECT number, guest, handle FROM player WHERE external_id = ?", id)[0]!;
const rows = (store: Store, table: "passkey" | "passkey_ask") => store.all(`SELECT * FROM ${table}`);

type Device = ReturnType<typeof authenticator>;
type Wrong = NonNullable<Parameters<Device["create"]>[1]>;
const optionsFor = (store: Store, id: string, now = NOW) => (passkeyOptions(store, id, SITE, "Game", LOTS, now) as any).options;
const askSignIn = (store: Store, now = NOW) => signInOptions(store, SITE, now).options;
/** What the route does before the object: the schema drops what it does not know. */
const made = (credential: object) => newPasskey.parse({ credential }).credential;
const signed = (credential: object) => passkeyAnswer.parse({ credential }).credential;
const save = (store: Store, id: string, device: Device, wrong: Wrong = {}, now = NOW) => savePasskey(store, id, made(device.create(optionsFor(store, id), wrong)), now) as any;
const signIn = (store: Store, device: Device, wrong: Wrong = {}, now = NOW) => usePasskey(store, signed(device.get(askSignIn(store), wrong)), now) as any;

const WRONG = { refused: "wrong_passkey" };

describe("the options", () => {
  it("name the site's domain, the handle and never the developer's id, and keep a hash of the challenge", () =>
    inside("options", (store) => {
      start(store, "secret-id-1001");
      const { handle } = row(store, "secret-id-1001");
      const options = optionsFor(store, "secret-id-1001");
      expect(options).toMatchObject({
        rp: { id: "game.example", name: "Game" },
        user: { id: handle, name: `Player ${handle.slice(0, 4)}`, displayName: `Player ${handle.slice(0, 4)}` },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        attestation: "none",
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
        excludeCredentials: [],
      });
      expect(Buffer.from(options.challenge, "base64url")).toHaveLength(32);
      expect(askSignIn(store)).toMatchObject({ rpId: "game.example", userVerification: "required", allowCredentials: [] });
      const kept = JSON.stringify(rows(store, "passkey_ask"));
      expect(kept).not.toContain(options.challenge);
      expect(JSON.stringify(options)).not.toContain("secret-id-1001");
      expect(rows(store, "passkey_ask")).toHaveLength(1);
    }));

  it("for a sign-in write nothing and use none of the day, however often they are asked for", () =>
    inside("options-free", (store) => {
      start(store, "g");
      const used = () => store.all("SELECT events, rows_written FROM usage_day");
      const before = used();
      const challenges = new Set(Array.from({ length: 50 }, () => askSignIn(store).challenge));
      expect(challenges.size).toBe(50);
      expect(rows(store, "passkey_ask")).toEqual([]);
      play(store, "g");
      const [now] = used() as { events: number; rows_written: number }[];
      const [then] = before as { events: number; rows_written: number }[];
      expect(now!.events).toBe(then!.events + 1);
      expect(now!.rows_written - then!.rows_written).toBeLessThan(20); // Those of the one event.
      for (const challenge of challenges) expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    }));

  it("take a web origin only, and a domain that is its host or above it", () => {
    const taken = (site: string, domain?: string) => passkeySite.safeParse({ site, domain }).success;
    for (const [site, domain] of [["https://game.example"], ["https://play.game.example:8443", "game.example"], ["http://localhost:5173"], ["https://app.localhost", "localhost"]]) {
      expect(taken(site!, domain), site).toBe(true);
    }
    for (const site of ["https://game.example/", "https://game.example/play", "https://game.example?a=1", "https://user@game.example", "http://game.example", "http://127.0.0.1:5173", "https://10.0.0.1", "https://[::1]", "ftp://game.example", "game.example", "android:apk-key-hash:abc", "", "null"]) {
      expect(taken(site), site).toBe(false);
    }
    for (const domain of ["example", "other.example", "ame.example", "play.game.example", "", ".game.example"]) expect(taken("https://game.example", domain), domain).toBe(false);
  });
});

describe("saving a passkey", () => {
  it("works with an EC key and with an RSA key, ends the guest, and keeps no more than it needs", () =>
    inside("save", (store) => {
      start(store, "g", "h");
      const [ec, rsa] = [authenticator(), authenticator({ kind: "rsa" })];
      expect(save(store, "g", ec)).toEqual({ passkeys: [{ id: ec.id, domain: "game.example", created_at: new Date(NOW).toISOString() }] });
      expect(save(store, "h", rsa)).toHaveProperty("passkeys");
      expect([row(store, "g").guest, row(store, "h").guest]).toEqual([0, 0]);
      expect(Object.keys(rows(store, "passkey")[0]!).sort()).toEqual(["created", "domain", "handle", "id", "key", "player"]);
      expect(signIn(store, ec)).toEqual({ player: "g" });
      expect(signIn(store, rsa)).toEqual({ player: "h" });
      // The two that made the passkeys are gone, and the two that signed in stay as used.
      expect(rows(store, "passkey_ask")).toEqual([expect.objectContaining({ player: null }), expect.objectContaining({ player: null })]);
      // A second one for the same player leaves out what they have.
      expect(optionsFor(store, "g").excludeCredentials).toEqual([{ type: "public-key", id: ec.id }]);
    }));

  it("keeps a player from being a guest again, also one who has no event yet", () =>
    inside("no-guest-again", (store) => {
      start(store, "g");
      startRun(store, { player: "early", board: "b" }, LOTS, NOW);
      for (const id of ["g", "early"]) save(store, id, authenticator());
      for (const id of ["g", "early"]) play(store, id, true);
      expect([row(store, "g").guest, row(store, "early").guest]).toEqual([0, 0]);
    }));

  it("refuses each thing that does not fit, saves nothing, and uses up the options that it found", () =>
    inside("save-refused", (store) => {
      start(store, "g");
      const wrongs: [string, Wrong][] = [
        ["another origin", { origin: "https://evil.example" }],
        ["an origin below the site", { origin: "https://play.game.example" }],
        ["another domain", { domain: "evil.example" }],
        ["nobody there", { flags: 0x44 }],
        ["touched, without the screen lock", { flags: 0x41 }],
        ["no key in it", { flags: 0x05 }],
        ["a copy of what cannot be copied", { flags: 0x55 }],
        ["a frame of another site", { crossOrigin: true }],
        ["another id inside", { inside: randomBytes(32) }],
        ["a shorter id inside", { inside: randomBytes(8) }],
      ];
      for (const [what, wrong] of wrongs) {
        expect(save(store, "g", authenticator(), wrong), what).toEqual(WRONG);
        expect(rows(store, "passkey_ask"), what).toEqual([]);
      }
      // These two do not reach the options: the browser's answer is not of the right kind, or names no challenge of ours.
      expect(save(store, "g", authenticator(), { type: "webauthn.get" })).toEqual(WRONG);
      expect(save(store, "g", authenticator(), { challenge: "not-ours" })).toEqual(WRONG);
      expect(rows(store, "passkey_ask")).toHaveLength(2);
      expect(save(store, "g", authenticator({ curve: "P-384" }))).toEqual(WRONG);
      expect(save(store, "g", authenticator({ kind: "rsa", bits: 1024 }))).toEqual(WRONG);
      // The algorithm says one thing and the key is another, or the key is no key.
      const device = authenticator();
      const sent = (more: object) => {
        const credential = made(device.create(optionsFor(store, "g")));
        return savePasskey(store, "g", { ...credential, response: { ...credential.response, ...more } }, NOW);
      };
      expect(sent({ publicKeyAlgorithm: -257 })).toEqual(WRONG);
      expect(sent({ publicKeyAlgorithm: -8 })).toEqual(WRONG);
      expect(sent({ publicKey: "AAAA" })).toEqual(WRONG);
      expect(sent({ authenticatorData: "AAAA" })).toEqual(WRONG);
      expect(sent({ clientDataJSON: "AAAA" })).toEqual(WRONG);
      expect(sent({ clientDataJSON: Buffer.from("null").toString("base64url") })).toEqual(WRONG);
      expect(rows(store, "passkey")).toEqual([]);
      expect(row(store, "g").guest).toBe(1);
    }));

  it("works once, for 10 minutes, for the player that it was asked for", () =>
    inside("save-once", (store) => {
      start(store, "g", "h");
      const credential = made(authenticator().create(optionsFor(store, "g")));
      expect(savePasskey(store, "h", credential, NOW)).toEqual(WRONG);
      expect(usePasskey(store, signed({ ...authenticator().get({ ...askSignIn(store), challenge: "x" }) }), NOW)).toEqual(WRONG);
      expect(savePasskey(store, "g", credential, NOW + 10 * MINUTE - 1)).toHaveProperty("passkeys");
      expect(savePasskey(store, "g", credential, NOW)).toEqual(WRONG);
      // Refused at the first try, the same options do not work at a second one.
      const options = optionsFor(store, "h");
      const device = authenticator();
      expect(savePasskey(store, "h", made(device.create(options, { origin: "https://evil.example" })), NOW)).toEqual(WRONG);
      expect(savePasskey(store, "h", made(device.create(options)), NOW)).toEqual(WRONG);
      expect(savePasskey(store, "h", made(device.create(optionsFor(store, "h"))), NOW + 10 * MINUTE)).toEqual(WRONG);
      expect(savePasskey(store, "nobody", credential, NOW)).toEqual({ refused: "no_player" });
      expect(passkeyOptions(store, "nobody", SITE, "Game", LOTS, NOW)).toEqual({ refused: "no_player" });
    }));

  it("refuses options for a sign-in, and a sign-in refuses options for saving", () =>
    inside("crossed", (store) => {
      start(store, "g");
      const device = authenticator();
      save(store, "g", device);
      const forSignIn = askSignIn(store);
      expect(savePasskey(store, "g", made(authenticator().create({ ...forSignIn, rp: { id: "game.example" }, user: { id: "x" } })), NOW)).toEqual(WRONG);
      const forSaving = optionsFor(store, "g");
      expect(usePasskey(store, signed(device.get({ ...forSaving, rpId: "game.example" })), NOW)).toEqual(WRONG);
      // Neither was found, so both still work for what they were asked for.
      expect(rows(store, "passkey_ask")).toHaveLength(1);
      expect(usePasskey(store, signed(device.get(forSignIn)), NOW)).toEqual({ player: "g" });
    }));

  it("takes each id once in the app, and 10 for one player", () =>
    inside("save-limits", (store) => {
      start(store, "g", "h");
      const device = authenticator();
      expect(save(store, "g", device)).toHaveProperty("passkeys");
      expect(save(store, "h", authenticator({ id: Buffer.from(device.id, "base64url") }))).toEqual(WRONG);
      expect(save(store, "g", device)).toEqual(WRONG);
      for (let i = 1; i < MOST_PASSKEYS - 1; i++) save(store, "g", authenticator());
      // Two sets of options are open at nine passkeys, and only one of the two still fits.
      const [first, second] = [optionsFor(store, "g"), optionsFor(store, "g")];
      expect(savePasskey(store, "g", made(authenticator().create(first)), NOW)).toHaveProperty("passkeys");
      expect(savePasskey(store, "g", made(authenticator().create(second)), NOW)).toEqual({ refused: "too_many_passkeys" });
      expect(passkeyOptions(store, "g", SITE, "Game", LOTS, NOW)).toEqual({ refused: "too_many_passkeys" });
      expect(rows(store, "passkey")).toHaveLength(MOST_PASSKEYS);
    }));
});

describe("signing in with a passkey", () => {
  it("answers the same to a wrong, an unknown, an old and a used one", () =>
    inside("use-refused", (store) => {
      start(store, "g", "h");
      const [device, other] = [authenticator(), authenticator()];
      save(store, "g", device);
      save(store, "h", other);
      const wrongs: [string, Wrong][] = [
        ["another origin", { origin: "https://evil.example" }],
        ["another domain", { domain: "evil.example" }],
        ["nobody there", { flags: 0x04 }],
        ["touched, without the screen lock", { flags: 0x01 }],
        ["a frame of another site", { crossOrigin: true }],
        ["another type", { type: "webauthn.create" }],
        ["a challenge that we did not make", { challenge: "not-ours" }],
      ];
      for (const [what, wrong] of wrongs) expect(signIn(store, device, wrong), what).toEqual(WRONG);
      const change = (part: "signature" | "authenticatorData" | "clientDataJSON" | "userHandle" | "id", to: (old: Buffer) => Buffer) => {
        const credential = signed(device.get(askSignIn(store)));
        if (part === "id") return usePasskey(store, { ...credential, id: to(Buffer.from(credential.id, "base64url")).toString("base64url") }, NOW);
        const value = to(Buffer.from(credential.response[part]!, "base64url")).toString("base64url");
        return usePasskey(store, { ...credential, response: { ...credential.response, [part]: value } }, NOW);
      };
      const flip = (at: number) => (old: Buffer) => {
        const copy = Buffer.from(old);
        copy[at < 0 ? copy.length + at : at]! ^= 1;
        return copy;
      };
      expect(change("signature", flip(-1))).toEqual(WRONG);
      expect(change("signature", () => Buffer.from("junk"))).toEqual(WRONG);
      expect(change("authenticatorData", flip(36))).toEqual(WRONG); // The counter, which is signed.
      expect(change("authenticatorData", (old) => Buffer.concat([old, Buffer.alloc(1)]))).toEqual(WRONG);
      expect(change("clientDataJSON", (old) => Buffer.concat([old, Buffer.from(" ")]))).toEqual(WRONG);
      expect(change("userHandle", () => Buffer.from(row(store, "h").handle, "base64url"))).toEqual(WRONG);
      expect(change("id", () => randomBytes(32))).toEqual(WRONG);
      // Somebody else's key under this id.
      expect(change("id", () => Buffer.from(other.id, "base64url"))).toEqual(WRONG);
      // One that failed is not kept.
      expect(rows(store, "passkey_ask")).toEqual([]);

      const credential = signed(device.get(askSignIn(store)));
      expect(usePasskey(store, credential, NOW + 10 * MINUTE)).toEqual(WRONG);
      expect(usePasskey(store, credential, NOW)).toEqual({ player: "g" });
      expect(usePasskey(store, credential, NOW)).toEqual(WRONG);
      // Signed again with the same bytes in another spelling, it is still the same challenge.
      const { challenge } = JSON.parse(Buffer.from(credential.response.clientDataJSON, "base64url").toString()) as { challenge: string };
      for (const again of [challenge, `${challenge}=`, ` ${challenge}`]) expect(signIn(store, device, { challenge: again }), again.slice(-3)).toEqual(WRONG);
      // The cleanup of that day comes while the challenge still lasts, and the answer stays used.
      clean(store, NOW + 9 * MINUTE);
      expect(usePasskey(store, credential, NOW + 9 * MINUTE)).toEqual(WRONG);
    }));

  it("refuses an answer that does not say whose passkey it is", () =>
    inside("use-no-handle", (store) => {
      start(store, "g");
      const device = authenticator();
      save(store, "g", device);
      const bare = device.get(askSignIn(store));
      for (const userHandle of [undefined, null, ""]) {
        const credential: any = { ...bare, response: { ...bare.response, userHandle } };
        expect(passkeyAnswer.safeParse({ credential }).success).toBe(false);
        expect(usePasskey(store, credential, NOW)).toEqual(WRONG);
      }
      expect(usePasskey(store, signed(bare), NOW)).toEqual({ player: "g" });
    }));

  it("takes a challenge only as this app made it", async () => {
    const other = await inside("use-made-other", (store) => askSignIn(store).challenge);
    await inside("use-made", (store) => {
      start(store, "g");
      const device = authenticator();
      save(store, "g", device);
      const { challenge } = askSignIn(store);
      const raw = Buffer.from(challenge, "base64url");
      const text = raw.subarray(32).toString();
      const [random, ends, site, domain] = text.split(" ");
      expect([Number(ends), site, domain]).toEqual([NOW + 10 * MINUTE, "https://game.example", "game.example"]);
      const forged = (changed: string, proof: Uint8Array = raw.subarray(0, 32)) => Buffer.concat([proof, Buffer.from(changed)]).toString("base64url");
      const later = text.replace(ends!, String(NOW + DAY));
      const tries: [string, string][] = [
        ["another app's", other],
        ["a later end", forged(later)],
        ["another site", forged(text.replace("https://game.example", "https://evil.example"))],
        ["other random bytes", forged(text.replace(random!, randomBytes(32).toString("base64url")))],
        ["no proof", forged(text, Buffer.alloc(0))],
        ["a proof of zeros", forged(text, Buffer.alloc(32))],
        ["the hash of a stored ask", forged(later, Buffer.from(store.hash(`passkey ${later}`), "hex"))],
        ["the proof alone", raw.subarray(0, 32).toString("base64url")],
        ["nothing", ""],
      ];
      for (const [what, wrong] of tries) expect(signIn(store, device, { challenge: wrong, origin: what === "another site" ? "https://evil.example" : undefined }), what).toEqual(WRONG);
      expect(rows(store, "passkey_ask")).toEqual([]);
      expect(signIn(store, device, { challenge })).toEqual({ player: "g" });
    });
  });

  it("takes a passkey only on its own domain", () =>
    inside("use-domain", (store) => {
      start(store, "g");
      const device = authenticator({ origin: "https://play.game.example" });
      const at = (domain: string) => passkeySite.parse({ site: "https://play.game.example", domain });
      const options = (passkeyOptions(store, "g", at("game.example"), "Game", LOTS, NOW) as any).options;
      expect(savePasskey(store, "g", made(device.create(options)), NOW)).toHaveProperty("passkeys");
      const use = (domain: string) => usePasskey(store, signed(device.get(signInOptions(store, at(domain), NOW).options)), NOW);
      expect(use("play.game.example")).toEqual(WRONG);
      expect(use("game.example")).toEqual({ player: "g" });
    }));

  it("stops at the day's limit before options for a new passkey are made", () =>
    inside("use-budget", (store) => {
      start(store, "g");
      expect(passkeyOptions(store, "g", SITE, "Game", room(0), NOW)).toMatchObject({ refused: "over_budget" });
      expect(rows(store, "passkey_ask")).toEqual([]);
    }));

  it("is over for a passkey that was removed", () =>
    inside("use-removed", (store) => {
      start(store, "g", "h");
      const [device, spare] = [authenticator(), authenticator()];
      save(store, "g", device);
      save(store, "g", spare);
      expect(removePasskey(store, "h", device.id, NOW)).toEqual({ removed: 0 });
      expect(removePasskey(store, "nobody", device.id, NOW)).toEqual({ removed: 0 });
      expect(removePasskey(store, "g", device.id, NOW)).toEqual({ removed: 1 });
      expect(removePasskey(store, "g", device.id, NOW)).toEqual({ removed: 0 });
      expect(signIn(store, device)).toEqual(WRONG);
      expect(signIn(store, spare)).toEqual({ player: "g" });
    }));
});

describe("the data of passkeys", () => {
  it("is in the player's copy without the key, and goes when the player is deleted or goes quiet", () =>
    inside("data", (store) => {
      start(store, "g", "h");
      const device = authenticator();
      save(store, "g", device);
      save(store, "h", authenticator());
      optionsFor(store, "g");
      signIn(store, device);
      expect(copyOf(store, "g")!.passkey_options).toEqual([{ site: "https://game.example", domain: "game.example", expires_at: new Date(NOW + 10 * MINUTE).toISOString() }]);
      expect(copyOf(store, "h")).not.toHaveProperty("passkey_options");
      expect(copyOf(store, "g")).toMatchObject({ passkeys: [{ id: device.id, domain: "game.example", created_at: new Date(NOW).toISOString() }] });
      expect(JSON.stringify(copyOf(store, "g"))).not.toContain(device.key);

      erase(store, "g", NOW, LOTS, NOW);
      expect(rows(store, "passkey")).toHaveLength(1);
      expect(rows(store, "passkey_ask")).toEqual([expect.objectContaining({ player: null })]);
      // No guest any more, so h stays well past the days of a guest, and goes as any player does.
      clean(store, NOW + 200 * DAY);
      expect(rows(store, "passkey")).toHaveLength(1);
      expect(rows(store, "passkey_ask")).toEqual([]);
      clean(store, NOW + 800 * DAY);
      expect(rows(store, "passkey")).toEqual([]);
    }));

  it("comes back from a copy of the app, and what waits for an answer does not", () =>
    inside("data-restore", (store) => {
      start(store, "g", "gone");
      const device = authenticator();
      save(store, "g", device);
      save(store, "gone", authenticator());
      optionsFor(store, "g");
      const copy: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next);
        copy.push(...piece.lines);
        if ((next = piece.next) === null) break;
      }
      expect(copy.join()).not.toMatch(/passkey_ask|challenge|"hash"/);
      store.change(NOW, () => {
        for (const table of ["player", "entry", "tally", "event_key", "passkey", "passkey_ask", "board"]) store.all(`DELETE FROM ${table}`);
      });
      // Deleted after the copy: neither the player nor their passkey comes back.
      store.change(NOW, () => store.all("INSERT INTO deleted (hash, at, received) VALUES (?, ?, ?)", store.hash("gone"), NOW, NOW));
      restorePart(store, copy, NOW);
      restorePart(store, copy, NOW);
      expect(store.all("SELECT id FROM passkey")).toEqual([{ id: device.id }]);
      expect(signIn(store, device)).toEqual({ player: "g" });
    }));

  it("stays with a player that a guest is merged into", () =>
    inside("data-merge", (store) => {
      start(store, "kept", "guest");
      const device = authenticator();
      save(store, "kept", device);
      // Who has a passkey is no guest, so nothing of theirs moves.
      expect(mergePlayers(store, "guest", { guest: "kept", add: false }, "m1", LOTS, NOW)).toEqual({ refused: "not_a_guest" });
      optionsFor(store, "guest");
      expect(mergePlayers(store, "kept", { guest: "guest", add: false }, "m2", LOTS, NOW)).toMatchObject({ duplicate: false });
      expect(rows(store, "passkey_ask")).toEqual([]);
      expect(signIn(store, device)).toEqual({ player: "kept" });
    }));

  it("moves to the player who stays in a merge with `any`, and still signs in with the handle that it was made for, also after a restore", () =>
    inside("data-move", (store) => {
      start(store, "old", "new");
      const [device, early] = [authenticator(), authenticator()];
      save(store, "old", device);
      save(store, "old", early);
      const { handle } = row(store, "old");
      const move = (into: string, from: string) => mergePlayers(store, into, { guest: from, add: false, any: true }, `${into} ${from}`, LOTS, NOW);
      // The player who stays is marked as a guest, and with a passkey is one no more.
      expect(row(store, "new").guest).toBe(1);
      expect(move("new", "old")).toMatchObject({ duplicate: false });
      expect(row(store, "new").guest).toBe(0);
      expect(row(store, "new").handle).not.toBe(handle);
      expect([signIn(store, device), signIn(store, early)]).toEqual([{ player: "new" }, { player: "new" }]);
      expect(copyOf(store, "new")!.passkeys).toMatchObject([{ handle }, { handle }]);
      // Through a player who did not exist, and then a copy of the app and back.
      expect(move("third", "new")).toMatchObject({ duplicate: false });
      const copy: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next);
        copy.push(...piece.lines);
        if ((next = piece.next) === null) break;
      }
      store.change(NOW, () => {
        for (const table of ["player", "entry", "tally", "event_key", "passkey", "passkey_ask", "board", "deleted"]) store.all(`DELETE FROM ${table}`);
      });
      restorePart(store, copy, NOW);
      expect([signIn(store, device), signIn(store, early)]).toEqual([{ player: "third" }, { player: "third" }]);
    }));

  it("are not left behind: a merge that would pass 10 for one player is refused, and changes nothing", () =>
    inside("data-many", (store) => {
      start(store, "full", "one");
      for (let i = 0; i < MOST_PASSKEYS; i++) save(store, "full", authenticator());
      const last = authenticator();
      save(store, "one", last);
      const before = [rows(store, "passkey"), store.all("SELECT * FROM player")];
      expect(mergePlayers(store, "full", { guest: "one", add: false, any: true }, "m", LOTS, NOW)).toEqual({ refused: "too_many_passkeys" });
      expect([rows(store, "passkey"), store.all("SELECT * FROM player")]).toEqual(before);
      expect(signIn(store, last)).toEqual({ player: "one" });
    }));
});

/** An app with a key, as a developer has it. */
async function newApp(workspace: string) {
  await madeStudio(workspace);
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  const app = (await createApp(env.DB, actor, "Game"))!;
  const secret = await secretFor(actor, app);
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${secret}`, ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  await call("POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }] });
  const event = (player: string, score: number, more: object = {}) =>
    call("POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "b", score }], ...more }, { "Idempotency-Key": `v${events++}` });
  return { app, secret, call, event };
}
const site = { site: "https://game.example" };

describe("the calls", () => {
  it("take a guest to a profile, to a new device, and merge what that device had", async () => {
    const { call, event } = await newApp("passkey-whole");
    await event("guest-1", 90, { guest: true });
    const phone = authenticator();

    const { options } = (await call("POST", "/players/guest-1/passkey-options", site)).body;
    const saved = await call("POST", "/players/guest-1/passkeys", { credential: phone.create(options) });
    expect(saved).toEqual({ status: 200, body: { passkeys: [{ id: phone.id, domain: "game.example", created_at: expect.any(String) }] } });
    expect((await call("GET", "/players/guest-1")).body).toMatchObject({ passkeys: saved.body.passkeys });
    expect((await call("GET", "/players/guest-1")).body.guest).toBe(undefined);

    // A new device plays as a guest first.
    await event("guest-2", 40, { guest: true });
    const asked = (await call("POST", "/passkey-options", site)).body;
    const found = await call("POST", "/passkeys", { credential: phone.get(asked.options) });
    expect(found).toEqual({ status: 200, body: { player: "guest-1" } });
    expect(await call("POST", "/players/guest-1/merge", { guest: "guest-2" }, { "Idempotency-Key": "signin-guest-2" })).toEqual({ status: 200, body: { duplicate: false } });
    expect((await call("GET", "/boards/b/top")).body).toMatchObject({ of: 1, list: [{ player: "guest-1", score: 90 }] });

    expect(await call("DELETE", `/players/guest-1/passkeys/${phone.id}`)).toEqual({ status: 200, body: { removed: 1 } });
    expect(await call("DELETE", `/players/guest-1/passkeys/${phone.id}`)).toEqual({ status: 200, body: { removed: 0 } });
    const again = (await call("POST", "/passkey-options", site)).body;
    expect(await call("POST", "/passkeys", { credential: phone.get(again.options) })).toMatchObject({ status: 404, body: { error: "wrong_passkey" } });
  });

  it("refuses garbage in every field, and repeats none of it", async () => {
    const { call, event } = await newApp("passkey-garbage");
    await event("g", 1, { guest: true });
    const device = authenticator();
    const { options } = (await call("POST", "/players/g/passkey-options", site)).body;
    const create = device.create(options);
    const get = device.get({ challenge: "x", rpId: "game.example" });
    const junk = ["MARK junk!", "MARK=", "a", "QR", "", "A".repeat(5000), 7, null, {}, ["AAAA"]];
    const tries: [string, object][] = [];
    for (const [path, credential] of [["/players/g/passkeys", create], ["/passkeys", get]] as const) {
      for (const value of junk) {
        for (const name of ["id", "rawId", "type"]) tries.push([path, { credential: { ...credential, [name]: value } }]);
        for (const name of Object.keys(credential.response).filter((name) => !["attestationObject", "transports"].includes(name))) {
          if (name === "publicKeyAlgorithm" && value === 7) continue; // A number is fine here.
          tries.push([path, { credential: { ...credential, response: { ...credential.response, [name]: value } } }]);
        }
      }
      tries.push([path, {}], [path, { credential: null }], [path, { credential, player: "g" }], [path, { credential: { ...credential, rawId: "AAAA" } }]);
    }
    for (const value of junk) tries.push(["/players/g/passkey-options", { site: value }], ["/passkey-options", { ...site, domain: value === "" ? "MARK" : value }]);
    for (const [path, body] of tries) {
      const said = await call("POST", path, body);
      // 60 sign-ins a minute, so the last of these can be slowed down.
      expect([400, 413, 429], `${path} ${JSON.stringify(body).slice(0, 200)}`).toContain(said.status);
      expect(JSON.stringify(said.body)).not.toContain("MARK");
    }
    expect((await call("POST", "/players/g/passkeys", "{")).body.error).toBe("bad_request");
    expect((await call("DELETE", "/players/g/passkeys/not%20an%20id")).status).toBe(400);
    expect((await call("POST", "/players/g/passkeys", "x".repeat(16 * 1024 + 1))).status).toBe(413);
    // None of it used the options up.
    expect((await call("POST", "/players/g/passkeys", { credential: create })).status).toBe(200);
  });

  it("keep each app's passkeys to itself, and tell nothing of another app's player", async () => {
    const [mine, theirs] = [await newApp("passkey-mine"), await newApp("passkey-theirs")];
    for (const app of [mine, theirs]) await app.event("same-id", 1, { guest: true });
    const device = authenticator();
    const { options } = (await mine.call("POST", "/players/same-id/passkey-options", site)).body;
    const create = device.create(options);
    const said: unknown[] = [];
    const ask = async (method: string, path: string, body?: unknown) => {
      const answer = await theirs.call(method, path, body);
      said.push(answer.body);
      return answer;
    };
    // My options and my credential, with their key.
    expect((await ask("POST", "/players/same-id/passkeys", { credential: create })).body.error).toBe("wrong_passkey");
    expect((await mine.call("POST", "/players/same-id/passkeys", { credential: create })).status).toBe(200);
    const theirOptions = (await ask("POST", "/passkey-options", site)).body.options;
    expect((await ask("POST", "/passkeys", { credential: device.get(theirOptions) })).body.error).toBe("wrong_passkey");
    const myOptions = (await mine.call("POST", "/passkey-options", site)).body.options;
    expect((await ask("POST", "/passkeys", { credential: device.get(myOptions) })).body.error).toBe("wrong_passkey");
    expect((await ask("DELETE", `/players/same-id/passkeys/${device.id}`)).body).toEqual({ removed: 0 });
    await ask("GET", "/players/same-id");
    await ask("POST", "/players/same-id/passkey-options", site);
    const all = JSON.stringify(said);
    for (const secret of [device.key, options.user.id, options.challenge, myOptions.challenge]) expect(all).not.toContain(secret);
    // The same answer from my app still works.
    expect((await mine.call("POST", "/passkeys", { credential: device.get(myOptions) })).body).toEqual({ player: "same-id" });
    // Deleted through the API, nothing of the player is left. What stays is that a challenge was used, without a player.
    await mine.call("POST", "/players/same-id/passkey-options", site);
    expect((await mine.call("DELETE", `/players/same-id?occurred_at=${new Date().toISOString()}`)).body.deleted).toBe(true);
    const left = await runInDurableObject(appObject(env, mine.app), ({ store }) => [rows(store, "passkey"), rows(store, "passkey_ask")]);
    expect(left).toEqual([[], [expect.objectContaining({ player: null })]]);
  });

  it("slows down sign-ins before anything is read, apart from typed codes", async () => {
    const { app, call } = await newApp("passkey-slow");
    const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
    expect(await call("POST", "/passkeys", {})).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(limit).toHaveBeenCalledWith({ key: `${app.id} passkeys` });
    expect(await call("POST", "/passkey-options", {})).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(limit).toHaveBeenLastCalledWith({ key: `${app.id} passkey-options` });
    limit.mockRestore();
  });
});
