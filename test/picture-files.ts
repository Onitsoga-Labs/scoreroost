import { crc32, deflateSync } from "node:zlib";

/* The smallest real picture of each type, made here, so that no file of a test comes from somewhere else. All are gray or one colour. */

export const bytes = (...parts: (number[] | Uint8Array | string)[]) => new Uint8Array(parts.flatMap((part) => [...(typeof part === "string" ? new TextEncoder().encode(part) : part)]));
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];
const le32 = (n: number) => u32(n).reverse();
const le24 = (n: number) => le32(n).slice(0, 3);

/* PNG. */
export const part = (name: string, data: Uint8Array | number[] = []) => {
  const body = bytes(name, data);
  return bytes(u32(data.length), body, u32(crc32(body)));
};
export const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const header = (width: number, height: number) => part("IHDR", [...u32(width), ...u32(height), 8, 0, 0, 0, 0]);
/** `extra` stands between the header and the pixels. */
export const png = (width = 256, height = 256, ...extra: Uint8Array[]) => bytes(SIGNATURE, header(width, height), ...extra, part("IDAT", deflateSync(new Uint8Array((width + 1) * height))), part("IEND"));

/* JPEG: one gray channel. Each block of 8 by 8 is two bits: no change of brightness, and end of block. */
export const segment = (marker: number, data: (number[] | string)[] | number[]) => {
  const body = typeof data[0] === "number" ? bytes(data as number[]) : bytes(...(data as (number[] | string)[]));
  return bytes([0xff, marker], u16(body.length + 2), body);
};
const oneCode = (table: number) => segment(0xc4, [table, 1, ...Array<number>(15).fill(0), 0]); // One code of one bit, for the value 0.
export const jpeg = (width = 256, height = 256, before: Uint8Array[] = [], after: Uint8Array[] = []) => {
  const bits = 2 * Math.ceil(width / 8) * Math.ceil(height / 8);
  return bytes(
    [0xff, 0xd8],
    ...before,
    segment(0xdb, [0, ...Array<number>(64).fill(1)]),
    segment(0xc0, [8, ...u16(height), ...u16(width), 1, 1, 0x11, 0]),
    oneCode(0x00),
    oneCode(0x10),
    segment(0xda, [1, 1, 0x00, 0, 63, 0]),
    Array<number>(Math.floor(bits / 8)).fill(0),
    bits % 8 ? [0xff >> (bits % 8)] : [],
    ...after,
    [0xff, 0xd9],
  );
};

/* WebP. */
export const chunk = (name: string, data: Uint8Array | number[]) => bytes(name, le32(data.length), data, data.length % 2 ? [0] : []);
export const riff = (...chunks: Uint8Array[]) => bytes("RIFF", le32(4 + chunks.reduce((all, { length }) => all + length, 0)), "WEBP", ...chunks);
/** Lossless: each of the five codes has one symbol, so the pixels take no bits at all. */
export const vp8l = (width = 256, height = 256) => {
  const bits: number[] = [];
  const put = (value: number, count: number) => bits.push(...Array.from({ length: count }, (_, i) => (value >> i) & 1));
  put(0x2f, 8);
  put(width - 1, 14);
  put(height - 1, 14);
  put(0, 4); // No alpha, version 0.
  put(0, 3); // No transform, no colour cache, one group of codes.
  for (let code = 0; code < 5; code++) put(1, 4); // A simple code with one symbol of one bit: 0.
  return chunk("VP8L", Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((byte, bit, at) => byte | (bit << at), 0)));
};
/** Only the header of the lossy form, which is all that we read. No decoder would take it. */
export const vp8 = (width = 256, height = 256) => chunk("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8]);
export const vp8x = (flags = 0, width = 256, height = 256) => chunk("VP8X", [flags, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]);
export const webp = (width = 256, height = 256) => riff(vp8l(width, height));
