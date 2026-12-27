import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

/**
 * A passkey made of software, for the tests. It builds what a browser gives the page as `credential.toJSON()`, with real keys and real signatures.
 * Every part can be turned wrong with `wrong`.
 */

type Wrong = {
  origin?: string;
  domain?: string;
  type?: string;
  flags?: number;
  crossOrigin?: boolean;
  challenge?: string;
  /** The id that stands inside the authenticator's data. */
  inside?: Buffer;
};
type Options = { challenge: string; rp?: { id: string }; rpId?: string; user?: { id: string } };

const text = (data: Buffer | string) => Buffer.from(data).toString("base64url");
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest();

export function authenticator({ kind = "ec", curve = "P-256", bits = 2048, origin = "https://game.example", id = randomBytes(32) } = {}) {
  const { publicKey, privateKey } = kind === "ec" ? generateKeyPairSync("ec", { namedCurve: curve }) : generateKeyPairSync("rsa", { modulusLength: bits });
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  let userHandle = text(randomBytes(9)); // Until it makes a passkey, a handle that nobody has.

  const client = (type: string, options: Options, wrong: Wrong) =>
    Buffer.from(JSON.stringify({ type: wrong.type ?? type, challenge: wrong.challenge ?? options.challenge, origin: wrong.origin ?? origin, crossOrigin: wrong.crossOrigin ?? false }));
  /** The hash of the domain, the flags, and a counter that stays at 0, as a synced passkey has it. */
  const data = (domain: string, flags: number) => Buffer.concat([sha256(domain), Buffer.from([flags, 0, 0, 0, 0])]);
  const whole = (response: object) => ({ id: text(id), rawId: text(id), type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {}, response });

  return {
    id: text(id),
    key: text(spki),
    create(options: Options, wrong: Wrong = {}) {
      userHandle = options.user!.id;
      const inside = wrong.inside ?? id;
      const length = Buffer.from([inside.length >> 8, inside.length & 255]);
      // Somebody was there, and a new key follows: 16 bytes for the model, the length of the id, the id, and the key, which we do not read.
      const authData = Buffer.concat([data(wrong.domain ?? options.rp!.id, wrong.flags ?? 0x45), Buffer.alloc(16), length, inside, Buffer.from([0xa0])]);
      return whole({
        clientDataJSON: text(client("webauthn.create", options, wrong)),
        attestationObject: text("not read"),
        authenticatorData: text(authData),
        publicKey: text(spki),
        publicKeyAlgorithm: kind === "ec" ? -7 : -257,
        transports: ["internal"],
      });
    },
    get(options: Options, wrong: Wrong = {}) {
      const authData = data(wrong.domain ?? options.rpId!, wrong.flags ?? 0x05);
      const clientData = client("webauthn.get", options, wrong);
      return whole({
        clientDataJSON: text(clientData),
        authenticatorData: text(authData),
        signature: text(sign("sha256", Buffer.concat([authData, sha256(clientData)]), privateKey)),
        userHandle,
      });
    },
  };
}
