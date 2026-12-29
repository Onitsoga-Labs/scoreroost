import { createECDH } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encrypted, isDevice, meaningOf, signed, webAddress } from "../worker/push";

/* The encryption of a browser's push against the example of the standard, addresses, and the file that a web game copies. */

const bytes = (text: string) => Buffer.from(text, "base64url");
// RFC 8291, section 5 and appendix A.
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  own: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("the encryption", () => {
  it("gives the bytes of the example in RFC 8291", async () => {
    const own = createECDH("prime256v1");
    own.setPrivateKey(bytes(RFC.own));
    expect((await encrypted(Buffer.from(RFC.text), RFC, own, bytes(RFC.salt))).toString("base64url")).toBe(RFC.body);
  });

  it("takes a new pair and a new salt each time", async () => {
    const [one, other] = await Promise.all([encrypted(Buffer.from("x"), RFC), encrypted(Buffer.from("x"), RFC)]);
    expect(one.subarray(0, 16)).not.toEqual(other.subarray(0, 16));
    expect(one.subarray(21, 86)).not.toEqual(other.subarray(21, 86));
  });
});

it("signs in as RFC 8292 says, and the public key proves it", async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const secret = Buffer.from((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer).toString("base64");
  const [head, claims, signature] = (await signed(secret, { typ: "JWT" }, { aud: "https://a.example", exp: 5 })).split(".") as [string, string, string];
  expect([JSON.parse(bytes(head).toString()), JSON.parse(bytes(claims).toString())]).toEqual([{ alg: "ES256", typ: "JWT" }, { aud: "https://a.example", exp: 5 }]);
  expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, bytes(signature), Buffer.from(`${head}.${claims}`))).toBe(true);
});

describe("a device", () => {
  it("is a browser at one of four makers only", () => {
    for (const good of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://web.push.apple.com/abc", "https://wns2-par02p.notify.windows.com/w/?token=abc", "https://fcm.googleapis.com:443/x"]) expect(webAddress(good), good).not.toBeNull();
    for (const bad of [
      "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", `https://me${"@"}fcm.googleapis.com/x`, `https://me:pw${"@"}web.push.apple.com/x`, "https://api.push.apple.com/3/device/x", "https://api.sandbox.push.apple.com/x",
      "https://game.example/x", "https://fcm.googleapis.com.game.example/x", "https://game.example/?https://fcm.googleapis.com", "https://push.apple.com/x", "https://notify.windows.com/x", "https://xnotify.windows.com/x", "https://xfcm.googleapis.com/x", "https://127.0.0.1/x", "fcm.googleapis.com/x", "",
    ]) expect(webAddress(bad), bad).toBeNull();
  });

  it("has keys that are a point and 16 bytes", async () => {
    const address = "https://fcm.googleapis.com/fcm/send/abc";
    const is = (keys?: { p256dh: string; auth: string }) => isDevice({ channel: "web", address, keys });
    const point = bytes(RFC.p256dh);
    expect(await is(RFC)).toBe(true);
    expect(await is()).toBe(false);
    expect(await is({ ...RFC, auth: Buffer.alloc(15).toString("base64url") })).toBe(false);
    expect(await is({ ...RFC, p256dh: point.subarray(0, 64).toString("base64url") })).toBe(false);
    expect(await is({ ...RFC, p256dh: Buffer.concat([Buffer.from([2]), point.subarray(1)]).toString("base64url") })).toBe(false);
    expect(await is({ ...RFC, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url") })).toBe(false); // Not on the curve.
  });

  it("is a token in the form of Apple or Google", async () => {
    const is = (channel: "apns" | "fcm", address: string) => isDevice({ channel, address, keys: undefined });
    expect([await is("apns", "aB".repeat(32)), await is("apns", "ab".repeat(100)), await is("fcm", `${"x".repeat(20)}:_-`)]).toEqual([true, true, true]);
    expect([await is("apns", "ab".repeat(31)), await is("apns", "ab".repeat(101)), await is("apns", "zz".repeat(32)), await is("apns", `../${"ab".repeat(32)}`), await is("fcm", "x".repeat(19)), await is("fcm", `${"x".repeat(20)}/`)]).toEqual([false, false, false, false, false, false]);
  });
});

it("reads an answer of a browser's maker by its status alone", () => {
  const is = (status: number, retry: string | null = null) => meaningOf("web", status, null, retry);
  expect([201, 403, 404, 410, 413, 400, 401, 429, 503, 302].map((status) => is(status).is)).toEqual(["sent", "gone", "gone", "gone", "failed", "failed", "failed", "wait", "wait", "wait"]);
  expect([is(429, "120").after, is(429, "1").after, is(429, "999999").after, is(429, "tomorrow").after]).toEqual([120_000, 60_000, 3_600_000, undefined]);
});

it("the file that a game copies shows a push and opens the game", async () => {
  const heard: Record<string, (event: object) => void> = {};
  const [shown, opened, waits]: [unknown[], string[], Promise<unknown>[]] = [[], [], []];
  let tabs: { focus: () => void }[] = [];
  vi.spyOn(globalThis, "addEventListener").mockImplementation(((name: string, run: (event: object) => void) => void (heard[name] = run)) as never);
  vi.stubGlobal("registration", { showNotification: async (...all: unknown[]) => void shown.push(all) });
  vi.stubGlobal("clients", { matchAll: async (which?: { includeUncontrolled?: boolean }) => (which?.includeUncontrolled ? tabs : []), openWindow: async (at: string) => void opened.push(at) });
  await Object.values(import.meta.glob("../public/push-worker.js"))[0]!();
  vi.restoreAllMocks();
  const say = async (name: string, event: object) => (heard[name]!({ ...event, waitUntil: (all: Promise<unknown>) => waits.push(all) }), Promise.all(waits));

  await say("push", { data: { json: () => ({ notification: { title: "Hi", body: "Play", tag: "t", silent: false, app_badge: 2, navigate: "https://game.example/", data: { kind: "news", news: 4 } } }) } });
  expect(shown).toEqual([["Hi", { body: "Play", icon: undefined, image: undefined, tag: "t", silent: false, data: { kind: "news", news: 4, navigate: "https://game.example/" } }]]);
  const press = (navigate?: string) => say("notificationclick", { notification: { close: () => {}, data: { navigate } } });
  await press("https://game.example/");
  await press();
  expect(opened).toEqual(["https://game.example/", "/"]);
  const focus = vi.fn();
  // The page that registered the file is not controlled by it before it loads again.
  tabs = [{ focus }];
  await press();
  expect([focus.mock.calls.length, opened.length]).toEqual([1, 2]);
  vi.unstubAllGlobals();
});
