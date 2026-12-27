import { createHash } from "node:crypto";

/* Certificates that a test makes for itself, in the form of those that sign purchases at Apple. No file of a certificate is in the repo. */

const EC = { name: "ECDSA", namedCurve: "P-384" };
const pack = (tag: number, ...parts: Uint8Array[]) => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const list = (...parts: Uint8Array[]) => pack(0x30, ...parts);
const number = (bytes: Uint8Array) => {
  let from = 0;
  while (from < bytes.length - 1 && !bytes[from]) from++;
  const rest = bytes.subarray(from);
  return pack(2, rest[0]! & 128 ? Buffer.concat([Buffer.from([0]), rest]) : rest);
};
function oid(text: string) {
  const [one, two, ...rest] = text.split(".").map(Number) as [number, number, ...number[]];
  const bytes = [one * 40 + two];
  for (let value of rest) {
    const piece = [value & 127];
    while ((value >>= 7)) piece.unshift((value & 127) | 128);
    bytes.push(...piece);
  }
  return pack(6, Buffer.from(bytes));
}
const SIGNED = list(oid("1.2.840.10045.4.3.3")); // ECDSA with SHA-384.
const name = (text: string) => list(pack(0x31, list(oid("2.5.4.3"), pack(12, Buffer.from(text)))));
const time = (at: number) => pack(23, Buffer.from(`${new Date(at).toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`));
const TRUE = pack(1, Buffer.from([255]));
const newKey = (namedCurve: string) => crypto.subtle.generateKey({ ...EC, namedCurve }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;

const LEAF_MARK = "1.2.840.113635.100.6.11.1";
const MIDDLE_MARK = "1.2.840.113635.100.6.2.1";
type Made = { der: Buffer; key: CryptoKeyPair; subject: string };
async function certificate(subject: string, issuer: Made | null, { ca = true, mark, from, to, curve = "P-384" }: { ca?: boolean; mark?: string | null; from: number; to: number; curve?: string }): Promise<Made> {
  const key = await newKey(curve);
  const more = [...(ca ? [list(oid("2.5.29.19"), TRUE, pack(4, list(TRUE)))] : []), ...(mark ? [list(oid(mark), pack(4, pack(5)))] : [])];
  const body = list(
    pack(0xa0, number(Buffer.from([2]))), number(Buffer.from([++made])), SIGNED, name(issuer?.subject ?? subject), list(time(from), time(to)), name(subject),
    Buffer.from((await crypto.subtle.exportKey("spki", key.publicKey)) as ArrayBuffer),
    ...(more.length ? [pack(0xa3, list(...more))] : []),
  );
  const raw = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-384" }, (issuer?.key ?? key).privateKey, body));
  return { der: list(body, SIGNED, pack(3, Buffer.from([0]), list(number(raw.subarray(0, 48)), number(raw.subarray(48))))), key, subject };
}
let made = 0;

export const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const DAY = 86_400_000;
type Wrong = { from?: number; to?: number; leafMark?: string | null; middleMark?: string | null; middleCa?: boolean; leafCa?: boolean };
/** Three certificates, the SHA-256 of the root, and a way to sign with them. What a test leaves out is as Apple does it. */
export async function madeChain({ from = Date.parse("2026-01-01T00:00:00Z"), to = from + 700 * DAY, leafMark = LEAF_MARK, middleMark = MIDDLE_MARK, middleCa = true, leafCa = false }: Wrong = {}) {
  const top = await certificate("Made-up Root", null, { from: from - 900 * DAY, to: to + 900 * DAY });
  const middle = await certificate("Made-up Authority", top, { ca: middleCa, mark: middleMark, from, to });
  const leaf = await certificate("Made-up Signing", middle, { ca: leafCa, mark: leafMark, from, to, curve: "P-256" });
  const x5c = [leaf, middle, top].map(({ der }) => der.toString("base64"));
  const sign = async (body: object, head: object = {}) => {
    const text = `${part({ alg: "ES256", x5c, ...head })}.${part(body)}`;
    return `${text}.${Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, leaf.key.privateKey, Buffer.from(text))).toString("base64url")}`;
  };
  return { x5c, root: createHash("sha256").update(top.der).digest("hex"), sign };
}
