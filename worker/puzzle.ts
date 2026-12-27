/*
 * The check that makes a script pay for each code that it asks for at sign-in to a copy. The browser works for half a second to a few seconds, and we look at the result once.
 * It reads nothing from the device, stores nothing and asks no other company, so it needs no banner. A page solves it, such as src/door.tsx. worker/code.ts makes and checks them. The forms of our website use Turnstile instead (`CHECK` in worker/website.ts), which works on our own addresses only.
 */

const TURNS = 1_000; // One guess. It is the browser's own fast code, so another script on the same computer gains little.
const AT_ONCE = 32;
/** So many right guesses make an answer. One hard guess would take the same time on average, but some people would wait five times as long. */
export const PARTS = 8;
/** The size of a puzzle, by how much of what the hour or the day has is used up. */
export const bitsFor = (filled: number) => 9 + Math.floor(3 * Math.min(0.99, filled));

/** Says how many zero bits a guess starts with. The address is part of it, so each address costs its own work. */
async function measure(puzzle: string, email: string) {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey("raw", bytes(`${puzzle} ${email}`), "PBKDF2", false, ["deriveBits"]);
  return async (guess: number) => Math.clz32(new DataView(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(String(guess)), iterations: TURNS }, key, 32)).getUint32(0));
}

/** Tries numbers until enough of them start with enough zero bits. Each bit doubles the work. `onPart` hears how many parts are done, each time that there are more. */
export async function solve(puzzle: string, email: string, bits: number, onPart?: (done: number) => void) {
  const zerosOf = await measure(puzzle, email);
  const found: number[] = [];
  for (let from = 0; found.length < PARTS; from += AT_ONCE) {
    const had = found.length;
    const zeros = await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => zerosOf(from + i)));
    zeros.forEach((n, i) => n >= bits && found.push(from + i));
    if (found.length > had) onPart?.(Math.min(PARTS, found.length));
  }
  return found.slice(0, PARTS);
}

/** Whether these guesses solve it. They must rise, so that one right guess does not count twice. The first wrong one ends the check. */
export async function fits(puzzle: string, email: string, bits: number, guesses: number[]) {
  if (guesses.length !== PARTS || guesses.some((guess, i) => i && guess <= guesses[i - 1]!)) return false;
  const zerosOf = await measure(puzzle, email);
  for (const guess of guesses) if ((await zerosOf(guess)) < bits) return false;
  return true;
}
