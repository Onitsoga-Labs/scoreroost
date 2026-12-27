import { expect, it } from "vitest";
import { scanSecrets } from "../scripts/secret-scan";

// Built in pieces, so that this file does not trip the scan.
const value = "a1B2".repeat(10);
const kinds = (text: string) => scanSecrets("f", text).map((hit) => hit.replace(/^f:\d+ {2}/, ""));

it("names the place of a key, not its value", () => {
  expect(scanSecrets("a.ts", `const x = 1;\nconst k = "sr_sk_${value}";`)).toEqual(["a.ts:2  ScoreRoost secret key"]);
});

it("finds every key that we make: base64url can hold - and _ anywhere", () => {
  const bytes = [Array(32).fill(0xfb), Array(32).fill(0xff), Array.from({ length: 32 }, (_, i) => i * 8)];
  for (const secret of bytes.map((all) => Buffer.from(all).toString("base64url"))) {
    for (const before of ["", "Bearer%20", "Bearer\\n", "_"]) expect(kinds(`${before}sr_sk_${secret}`), before + secret).toEqual(["ScoreRoost secret key"]);
    expect(kinds(`sr_ck_${secret}`), secret).toEqual(["ScoreRoost copy key"]);
    expect(kinds(`sr_ak_${secret}`), secret).toEqual(["ScoreRoost agent key"]);
    for (const prefix of ["sr_pt_", "sr_ps_", "sr_wh_", "sr_rc_"]) expect(kinds(`${prefix}${secret}`), secret).toEqual(["ScoreRoost token, webhook secret or move code"]);
  }
});

it("finds the keys this project will use", () => {
  expect(kinds(`sk_live_${value}`)).toEqual(["Stripe key"]);
  expect(kinds(`rk_test_${value}`)).toEqual(["Stripe key"]);
  expect(kinds(`whsec_${value}`)).toEqual(["Stripe webhook secret"]);
  expect(kinds(`cfut_${value}`)).toEqual(["Cloudflare token"]);
  expect(kinds(`GOCSPX-${value}`)).toEqual(["Google client secret"]);
  expect(kinds("-----BEGIN RSA " + "PRIVATE KEY-----")).toEqual(["private key"]);
  for (const name of ["BETTER_AUTH_SECRET", "GITHUB_CLIENT_SECRET", "TURNSTILE_SECRET_KEY", "CLOUDFLARE_API_TOKEN", "PLAYER_HASH_KEY"]) {
    for (const line of [`${name}=${value}`, `${name} = "${value}"`, `"${name}": "${value}"`]) expect(kinds(line), line).toEqual(["long secret-looking value"]);
  }
});

it("passes plain text, a prefix alone, a name and a marked fake", () => {
  expect(kinds("Secret keys start with sr_sk_ and stay on the server.")).toEqual([]);
  expect(kinds("const token = readTheTokenFromTheRequestHeaderAndCheckIt(request)")).toEqual([]);
  expect(kinds(`sr_sk_${value} secret-scan:allow`)).toEqual([]);
});
