import { SHOTS } from "../worker/listing-words";
import type { Problem } from "./api";

/* A logo, an icon, a banner or a screenshot from a picture of the person. The browser draws it new, and only the drawing is ever sent: the place, the camera and all else in the file stay here. */

type Way = [type: string, quality?: number];
const JPEG = [0.9, 0.75, 0.5].map((quality): Way => ["image/jpeg", quality]);
const WEBP: Way[] = [0.92, 0.75, 0.5].map((quality) => ["image/webp", quality]);
/** As KINDS in worker/pictures.ts, with the forms to try, the best one first. A game engine such as Unity opens no WebP, so what a game loads is a PNG or a JPEG when it fits. */
const SHAPES = {
  logo: { width: 256, height: 256, most: 200 * 1024, ways: WEBP },
  icon: { width: 256, height: 256, most: 200 * 1024, ways: [["image/png"], ...WEBP] as Way[] },
  banner: { width: 1200, height: 400, most: 300 * 1024, ways: JPEG },
  wide: { ...SHOTS.wide, most: 400 * 1024, ways: JPEG },
  tall: { ...SHOTS.tall, most: 400 * 1024, ways: JPEG },
};
export type Shape = keyof typeof SHAPES;
/** What a JPEG has where the picture does not cover it. A banner stands on white, and a screenshot between dark bars. */
const GROUNDS: Partial<Record<Shape, string>> = { banner: "#fff", wide: "#000", tall: "#000" };
const MOST_PIXELS = 64_000_000; // A photo of a phone has 48 million at most. Each pixel takes 4 bytes while we draw.

const cannotOpen: Problem = { code: "not_a_picture", message: "Your browser cannot open this file as a picture. Choose a PNG, a JPEG or a WebP." };
const tooLarge: Problem = { code: "picture_too_large", message: "This picture is too large to open here. Make it 4,000 pixels wide or less, then choose it again." };
const tooFull: Problem = { code: "picture_too_large", message: "Your browser cannot make this picture small enough. Choose one with fewer details." };

/** Both ways to put a picture into the square. A square one has no `whole`: it is the same. A banner is always filled. Of a screenshot nothing is cut: `fill` has all of it. */
export type Cuts = { fill: Blob; whole?: Blob; shape: Shape };

/** Where a picture stands on its ground: over all of it, or with all of the picture in it. */
export function placeOn(width: number, height: number, whole: boolean, shape: Shape = "logo"): [x: number, y: number, width: number, height: number] {
  const to = SHAPES[shape];
  const scale = (whole ? Math.min : Math.max)(to.width / width, to.height / height);
  return [(to.width - width * scale) / 2, (to.height - height * scale) / 2, width * scale, height * scale];
}

const PNG_PARTS = ["IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "IDAT", "IEND"];
/** Safari writes no WebP, and puts a small EXIF part into each PNG that it makes. The server refuses every note in a file, so only the picture and its colours stay. */
export function onlyPicture(png: Uint8Array<ArrayBuffer>) {
  const parts = [png.subarray(0, 8)];
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let at = 8; at + 12 <= png.length; ) {
    const end = at + 12 + view.getUint32(at);
    if (PNG_PARTS.includes(String.fromCharCode(...png.subarray(at + 4, at + 8)))) parts.push(png.subarray(at, end));
    at = end;
  }
  return parts;
}

/** The same for a JPEG: its notes stand before the picture, each in a part of its own. */
export function onlyJpeg(jpeg: Uint8Array<ArrayBuffer>) {
  const parts = [jpeg.subarray(0, 2)];
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  let at = 2;
  // FFDA is where the picture itself starts.
  while (at + 4 <= jpeg.length && jpeg[at + 1] !== 0xda) {
    const end = at + 2 + view.getUint16(at + 2);
    if (jpeg[at + 1]! < 0xe0 || [0xe0, 0xe2, 0xee].includes(jpeg[at + 1]!)) parts.push(jpeg.subarray(at, end));
    at = end;
  }
  return [...parts, jpeg.subarray(at)];
}
const CLEAN: Record<string, typeof onlyPicture> = { "image/png": onlyPicture, "image/jpeg": onlyJpeg };

async function draw(picture: CanvasImageSource, width: number, height: number, whole: boolean, shape: Shape): Promise<Blob> {
  const { width: w, height: h, most, ways } = SHAPES[shape];
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const pen = canvas.getContext("2d")!;
  pen.imageSmoothingQuality = "high";
  const ground = GROUNDS[shape];
  if (ground) (pen.fillStyle = ground), pen.fillRect(0, 0, w, h);
  pen.drawImage(picture, ...placeOn(width, height, whole, shape)); // What it does not cover stays transparent.
  for (const [type, quality] of ways) {
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality)); // A browser without WebP gives a PNG.
    if (!made) throw cannotOpen;
    const clean = CLEAN[made.type];
    const file = clean ? new Blob(clean(new Uint8Array(await made.arrayBuffer())), { type: made.type }) : made;
    if (file.size <= most) return file;
  }
  throw tooFull;
}

/** Throws a Problem when it cannot. A screenshot is wide or tall, as the picture is. */
export async function redraw(file: Blob, as: Shape | "screenshot" = "logo"): Promise<Cuts> {
  const address = URL.createObjectURL(file);
  try {
    // The browser reads the size without all the pixels, so a huge picture stops here.
    const image = new Image();
    await new Promise((onload, onerror) => Object.assign(image, { onload, onerror, src: address })).catch(() => Promise.reject(cannotOpen));
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) throw cannotOpen;
    if (naturalWidth * naturalHeight > MOST_PIXELS) throw tooLarge;
    // It reads the pixels away from the page, and turns a photo as its camera says. It takes no SVG, which the image itself can draw.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
    const [picture, width, height] = bitmap ? [bitmap, bitmap.width, bitmap.height] : [image, naturalWidth, naturalHeight];
    const shape = as !== "screenshot" ? as : width >= height ? "wide" : "tall";
    try {
      return { shape, fill: await draw(picture, width, height, as === "screenshot", shape), ...((shape === "logo" || shape === "icon") && width !== height && { whole: await draw(picture, width, height, true, shape) }) };
    } finally {
      bitmap?.close();
    }
  } finally {
    URL.revokeObjectURL(address);
  }
}
