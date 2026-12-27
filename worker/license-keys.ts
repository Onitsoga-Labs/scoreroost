/**
 * The public keys that a license can be signed with, by their id: the 32 bytes of an Ed25519 key, in base64url.
 * EMPTY until the owner makes the two keys with `bun scripts/license.ts new-key <id> <file>`, which prints the line for this list.
 * Two are in the first release, so that a leak of the first one needs no update before the next license. Until then every license is refused.
 */
export const LICENSE_KEYS: Record<string, string> = {};
