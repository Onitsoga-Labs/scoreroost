import { randomBytes } from "node:crypto";

/** 32 signs, so each is 5 bits. Without 0, O, 1 and I, which people read as each other. */
export const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A random code that a person can type. */
export const lettersOf = (length: number) => Array.from(randomBytes(length), (byte) => LETTERS[byte & 31]).join("");
