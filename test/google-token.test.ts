import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { forgetGoogleTokens, googleToken } from "../worker/google-token";

/* The sign-in at Google with a service account. The keys are made here, and Google is answered here. */

const SCOPE = "https://www.googleapis.com/auth/made-up";
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const MINUTE = 60_000;
let pair: CryptoKeyPair;
let account: { email: string; private_key: string };
let asked: { url: string; body: URLSearchParams; redirect?: string; signal?: unknown }[] = [];
let logged: string[] = [];
let answer: () => Response | Promise<Response>;

beforeAll(async () => {
  pair = (await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as CryptoKeyPair;
  const bytes = Buffer.from((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer).toString("base64");
  const line = (word: string) => `-----${word} ${"PRIVATE"} KEY-----\n`;
  account = { email: "push@made-up.iam.gserviceaccount.com", private_key: `${line("BEGIN")}${bytes.replace(/.{64}/g, "$&\n")}\n${line("END")}` };
});
beforeEach(() => {
  forgetGoogleTokens();
  [asked, logged] = [[], []];
  answer = () => Response.json({ access_token: `token-${asked.length}`, expires_in: 3599, token_type: "Bearer" });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    asked.push({ url: String(input), body: new URLSearchParams(String(init?.body)), redirect: init?.redirect, signal: init?.signal });
    return answer();
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("signs who asks and for what, and Google can check it", async () => {
  expect(await googleToken(account, SCOPE)).toEqual({ token: "token-1" });
  const [{ url, body, redirect, signal }] = asked as [(typeof asked)[number]];
  expect([url, redirect, body.get("grant_type")]).toEqual(["https://oauth2.googleapis.com/token", "manual", "urn:ietf:params:oauth:grant-type:jwt-bearer"]);
  expect(signal).toBeInstanceOf(AbortSignal);
  const [head, said, signature] = body.get("assertion")!.split(".") as [string, string, string];
  expect(await crypto.subtle.verify(RSA.name, pair.publicKey, Buffer.from(signature, "base64url"), Buffer.from(`${head}.${said}`))).toBe(true);
  expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(Buffer.from(said, "base64url").toString());
  expect(claims).toEqual({ iss: account.email, scope: SCOPE, aud: url, iat: expect.any(Number), exp: claims.iat + 3600 });
  expect(Math.abs(claims.iat - Date.now() / 1000)).toBeLessThan(120);
});

it("asks once until 5 minutes before the end, for each account and scope", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  await googleToken(account, SCOPE);
  vi.setSystemTime(start + 54 * MINUTE);
  expect(await googleToken(account, SCOPE)).toEqual({ token: "token-1" });
  expect(await googleToken(account, `${SCOPE}.other`)).toEqual({ token: "token-2" });
  expect(await googleToken({ ...account, email: "other@made-up.iam.gserviceaccount.com" }, SCOPE)).toEqual({ token: "token-3" });
  vi.setSystemTime(start + 55 * MINUTE);
  expect(await googleToken(account, SCOPE)).toEqual({ token: "token-4" });
});

it("tells a refusal from an answer that did not come, and keeps neither", async () => {
  const refused = [400, 401, 403].map((status) => () => Response.json({ error: "invalid_grant" }, { status }));
  const silent = [
    () => new Response(null, { status: 503 }),
    () => new Response(null, { status: 429 }),
    () => new Response(null, { status: 302, headers: { Location: "https://elsewhere.example.test/" } }),
    () => new Response("not JSON"),
    () => Response.json({ access_token: "", expires_in: 1 }),
    () => Response.json({ access_token: "t", expires_in: 3599, more: "x".repeat(20_000) }),
    () => Promise.reject(new Error(`no answer for ${account.private_key}`)),
  ];
  for (const one of refused) expect(await ((answer = one), googleToken(account, SCOPE))).toEqual({ failed: "refused" });
  for (const one of silent) expect(await ((answer = one), googleToken(account, SCOPE))).toEqual({ failed: "silent" });
  expect(asked).toHaveLength(refused.length + silent.length);
  expect(logged).toEqual([]);
});

it("asks nobody with a text that is no key", async () => {
  for (const private_key of ["", "nothing", account.private_key.slice(0, 400)]) expect(await googleToken({ ...account, private_key }, SCOPE)).toEqual({ failed: "refused" });
  expect(asked).toEqual([]);
});
