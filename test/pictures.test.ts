import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Actor, createApp, createTestApp } from "../worker/apps";
import { backUp } from "../worker/backup";
import { dateOf } from "../worker/app-object/store";
import type { Apps } from "../worker/contract";
import { deleteApp, deleteStudio } from "../worker/deletion";
import { SHOTS } from "../worker/listing-words";
import { checkPicture, forgetPictures, keyOf, takeDown } from "../worker/pictures";
import { Person, SITE, studioOf, worker } from "./agent";
import { SIGNATURE, bytes, chunk, header, jpeg, part, png, riff, segment, vp8, vp8l, vp8x, webp } from "./picture-files";

afterEach(() => vi.restoreAllMocks());

const SMALLEST = { "image/png": png(), "image/jpeg": jpeg(), "image/webp": webp() };
const refused = (file: Uint8Array) => (checkPicture(file, "logo") as { no?: string }).no;

describe("the check of a file", () => {
  it("takes a picture of each type and form, in the size of its kind", () => {
    for (const [type, file] of Object.entries(SMALLEST)) expect(checkPicture(file, "logo")).toEqual({ type });
    // The extended and the lossy form of WebP, and a JPEG with the usual first segment.
    expect(checkPicture(riff(vp8x(0x10), chunk("ALPH", [0]), vp8()), "logo")).toEqual({ type: "image/webp" });
    expect(checkPicture(riff(vp8x(0x20), chunk("ICCP", [1, 2, 3]), vp8l()), "logo")).toEqual({ type: "image/webp" });
    expect(checkPicture(jpeg(256, 256, [segment(0xe0, ["JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]]), segment(0xe2, ["ICC_PROFILE\0", [1, 1]]), segment(0xee, ["Adobe", [0, 100, 0, 0, 0, 0, 1]])]), "logo")).toEqual({ type: "image/jpeg" });
    expect(checkPicture(png(256, 256, part("sRGB", [0]), part("pHYs", Array<number>(9).fill(0))), "logo")).toEqual({ type: "image/png" });
  });

  it("refuses every other size", () => {
    for (const [width, height] of [[255, 256], [256, 257], [512, 512], [1, 1]] as const)
      for (const file of [png(width, height), jpeg(width, height), webp(width, height), riff(vp8(width, height))]) expect(refused(file), `${width} by ${height}`).toBe("picture_size");
    expect(refused(png(900, 1600))).toBe("picture_size");
    // A small canvas must not hide a large image, nor the other way.
    expect(refused(riff(vp8x(), vp8l(4000, 4000)))).toBe("broken_picture");
    expect(refused(riff(vp8x(0, 4000, 4000), vp8l()))).toBe("broken_picture");
    // Nor a second header, a second frame or a second image.
    expect(refused(png(256, 256, header(4000, 4000)))).toBe("broken_picture");
    expect(refused(jpeg(256, 256, [], [segment(0xc0, [8, 15, 160, 15, 160, 1, 1, 0x11, 0])]))).toBe("broken_picture");
    expect(refused(riff(vp8l(), vp8l(4000, 4000)))).toBe("broken_picture");
  });

  it("refuses more bytes than its kind may have", () => {
    const big = png(256, 256, part("prVt", new Uint8Array(200 * 1024)));
    expect(refused(big)).toBe("picture_too_large");
  });

  it("refuses what is no PNG, JPEG or WebP, whatever its name would say", () => {
    for (const text of ['<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><script>alert(1)</script></svg>', '<?xml version="1.0"?><svg/>', "<!doctype html><script>alert(1)</script>", "GIF89a", "BM", "RIFF\0\0\0\0WAVEfmt ", ""])
      expect(refused(bytes(text)), text).toBe("not_a_picture");
    // The first bytes of a PNG with a page behind them.
    expect(refused(bytes(SIGNATURE, "<svg onload=alert(1)>"))).toBe("broken_picture");
  });

  it("refuses a picture that moves", () => {
    expect(refused(png(256, 256, part("acTL", [0, 0, 0, 2, 0, 0, 0, 0])))).toBe("picture_moves");
    expect(refused(png(256, 256, part("fcTL", Array<number>(26).fill(0))))).toBe("picture_moves");
    expect(refused(riff(vp8x(0x02), chunk("ANIM", Array<number>(6).fill(0)), chunk("ANMF", Array<number>(24).fill(0))))).toBe("picture_moves");
    expect(refused(riff(vp8x(0x02), vp8l()))).toBe("picture_moves"); // The flag alone.
    expect(refused(riff(vp8x(), chunk("ANIM", Array<number>(6).fill(0)), vp8l()))).toBe("picture_moves"); // The part alone.
  });

  it("refuses EXIF, XMP and the text parts of PNG", () => {
    for (const name of ["eXIf", "tEXt", "zTXt", "iTXt"]) expect(refused(png(256, 256, part(name, bytes("XML:com.adobe.xmp\0 here")))), name).toBe("picture_extras");
    const exif = segment(0xe1, ["Exif\0\0", [0x4d, 0x4d, 0, 0x2a]]);
    const xmp = segment(0xe1, ["http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>"]);
    for (const file of [jpeg(256, 256, [exif]), jpeg(256, 256, [xmp]), jpeg(256, 256, [], [exif])]) expect(refused(file)).toBe("picture_extras"); // Also after the data.
    // Also what no list of ours names.
    for (const name of ["abCd", "tIME"]) expect(refused(png(256, 256, part(name, bytes("By Jane"))))).toBe("picture_extras");
    for (const [marker, text] of [[0xed, "Photoshop 3.0\0By Jane"], [0xfe, "<script>"], [0xe5, "x"]] as const) expect(refused(jpeg(256, 256, [segment(marker, [text])]))).toBe("picture_extras");
    expect(refused(riff(vp8x(), vp8l(), chunk("NOTE", bytes("By Jane"))))).toBe("picture_extras");
    for (const file of [riff(vp8x(), vp8l(), chunk("EXIF", [1])), riff(vp8x(), vp8l(), chunk("XMP ", [1, 2])), riff(vp8x(0x08), vp8l()), riff(vp8x(0x04), vp8l())]) expect(refused(file)).toBe("picture_extras");
  });

  it("refuses bytes after the end", () => {
    for (const [type, file] of Object.entries(SMALLEST)) {
      expect(refused(bytes(file, [0])), type).toBe("picture_extras");
      expect(refused(bytes(file, "<script>")), type).toBe("picture_extras");
    }
    expect(refused(bytes(jpeg(), jpeg()))).toBe("picture_extras"); // Also a second picture that ends like one.
  });

  it("refuses a file that is cut at any length, and never throws", () => {
    for (const [type, file] of [...Object.entries(SMALLEST), ["extended", riff(vp8x(), vp8l())], ["lossy", riff(vp8())]] as const)
      for (let length = 0; length < file.length; length++) expect(["not_a_picture", "broken_picture"], `${type} cut to ${length}`).toContain(refused(file.slice(0, length)));
    expect(checkPicture(new Uint8Array(0), "logo")).toEqual({ no: "not_a_picture" });
  });

  it("never throws on a file with one wrong byte", () => {
    for (const file of [...Object.values(SMALLEST), riff(vp8x(), vp8l())])
      for (let at = 0; at < file.length; at++)
        for (const wrong of [0, 1, 0x7f, 0xd9, 0xff]) {
          const bad = file.slice();
          bad[at] = wrong;
          expect(() => checkPicture(bad, "logo")).not.toThrow();
        }
  });
});

/* The routes. */

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const files = async () => (await env.FILES.list()).objects.map(({ key }) => key).sort();
/** Where the file of each row has to be. */
const rows = async () => (await env.DB.prepare("SELECT id, workspace, app, kind, type FROM picture").all<Parameters<typeof keyOf>[0]>()).results.map(keyOf).sort();
const fromPage = { Origin: SITE, "Sec-Fetch-Mode": "cors" };
/** A call of our pages. A file goes as it is, anything else as JSON. The type that it says is not looked at. */
const call = async (who: Person, method: string, path: string, body?: Uint8Array | ReadableStream | object, headers: Record<string, string> = {}) => {
  const raw = body instanceof Uint8Array || body instanceof ReadableStream;
  const res = await who.open(path, { method, headers: { ...fromPage, "Content-Type": "text/html", ...headers }, body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const seen = async (who: Person) => (await (await who.open("/api/apps")).json()) as Apps;

let ann: Person;
let actor: Actor;
let app: string;
const studioLogo = () => `/api/studios/${actor.workspace}/logo`;
const appLogo = (id = app) => `/api/apps/${id}/logo`;
const logoIn = (table: "workspace" | "app", id: string) => first<{ logo: string | null }>(`SELECT logo FROM ${table} WHERE id = ?`, id).then((row) => row!.logo);
const upload = async (who: Person, path: string, file: Uint8Array = png()) => {
  const res = await call(who, "POST", path, file);
  expect(res, path).toEqual({ status: 200, body: { logo: expect.stringMatching(/^\/picture\/[\w-]{16}$/) } });
  return res.body.logo as string;
};
const idIn = (address: string) => address.slice("/picture/".length);

async function signedIn(email: string) {
  const person = new Person(email);
  await person.signIn();
  const user = (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", email))!.id;
  return { person, actor: await studioOf(env.DB, user) };
}
const join = (who: Actor, role: string) => run("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", actor.workspace, who.user, role, Date.now());

beforeAll(async () => {
  ({ person: ann, actor } = await signedIn("ann@scoreroost.test"));
  app = (await createApp(env.DB, actor, "Night Owl"))!.id;
});
beforeEach(async () => {
  await run("DELETE FROM verification WHERE identifier LIKE 'pictures by %'");
  await forgetPictures(env, { workspace: actor.workspace });
  await run("UPDATE workspace SET logo = NULL, state = 'active', frozen = NULL");
  await run("UPDATE app SET logo = NULL, status = 'live'");
  await run("DELETE FROM member WHERE workspace = ? AND role <> 'owner'", actor.workspace);
});

describe("a logo", () => {
  it("is stored under its studio, shown in what the pages read, and takes the place of the old one", async () => {
    for (const [type, file] of Object.entries(SMALLEST)) {
      const address = await upload(ann, studioLogo(), file);
      const id = idIn(address);
      const key = `studios/${actor.workspace}/logo/${id}.${{ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[type]}`;
      expect([await rows(), await files()]).toEqual([[key], [key]]);
      expect(await first("SELECT app, kind, type, bytes, made_by FROM picture")).toEqual({ app: null, kind: "logo", type, bytes: file.length, made_by: actor.user });
      expect((await seen(ann)).workspaces).toMatchObject([{ logo: address }]);
      const shown = await worker(`${SITE}${address}`);
      expect([shown.status, shown.headers.get("Content-Type")]).toEqual([200, type]);
      expect(new Uint8Array(await shown.arrayBuffer())).toEqual(file);
    }
    const two = await upload(ann, appLogo());
    expect((await seen(ann)).apps).toMatchObject([{ id: app, logo: two }]);
    expect(await (await ann.open(`/api/apps/${app}`)).json()).toMatchObject({ logo: two });
    expect(((await (await ann.open("/api/people")).json()) as any).workspaces[0].logo).toMatch(/^\/picture\//);
    expect(await rows()).toHaveLength(2); // The studio's and the app's.
    expect((await env.DB.prepare("SELECT what, app FROM trail WHERE what GLOB '*.logo*' ORDER BY id DESC LIMIT 1").first())).toEqual({ what: "app.logo", app });
  });

  it("can be one of our own drawings, and can be taken away", async () => {
    for (const [path, table, id] of [[studioLogo(), "workspace", actor.workspace], [appLogo(), "app", app]] as const) {
      await upload(ann, path);
      expect(await call(ann, "POST", path, { own: 11 })).toEqual({ status: 200, body: { logo: "own:11" } });
      expect([await logoIn(table, id), await rows(), await files()]).toEqual(["own:11", [], []]);
      expect(await call(ann, "POST", path, { own: 0 })).toEqual({ status: 200, body: { logo: "own:0" } });
      await upload(ann, path);
      expect(await call(ann, "DELETE", path)).toEqual({ status: 200, body: { logo: null } });
      expect([await logoIn(table, id), await rows(), await files()]).toEqual([null, [], []]);
      expect(await call(ann, "DELETE", path)).toEqual({ status: 200, body: { logo: null } }); // Again.
      for (const bad of [{}, { own: 12 }, { own: -1 }, { own: 1.5 }, { own: "1" }, { own: 1, other: 1 }]) expect((await call(ann, "POST", path, bad)).body.error, JSON.stringify(bad)).toBe("bad_request");
      expect((await call(ann, "POST", path, bytes("{broken"))).body.error).toBe("bad_request");
      expect(await logoIn(table, id)).toBe(null);
    }
    expect((await seen(ann)).workspaces).toMatchObject([{ logo: null }]);
    expect((await env.DB.prepare("SELECT what, count(*) AS n FROM trail WHERE what GLOB 'workspace.logo_remove'").first())).toMatchObject({ n: expect.any(Number) });
  });

  it("is refused with a code and a text, and nothing is stored", async () => {
    const old = await upload(ann, studioLogo());
    const bad: [Uint8Array, number, string][] = [
      [bytes("<svg/>"), 422, "not_a_picture"],
      [bytes(SIGNATURE, "<!doctype html>"), 422, "broken_picture"],
      [png(128, 128), 422, "picture_size"],
      [png(256, 256, part("acTL", [0, 0, 0, 2, 0, 0, 0, 0])), 422, "picture_moves"],
      [png(256, 256, part("tEXt", [1])), 422, "picture_extras"],
      [new Uint8Array(0), 422, "not_a_picture"],
    ];
    for (const [file, status, error] of bad) expect(await call(ann, "POST", studioLogo(), file)).toEqual({ status, body: { error, message: expect.stringMatching(/\.$/) } });
    expect([await logoIn("workspace", actor.workspace), (await rows()).length, (await files()).length]).toEqual([idIn(old), 1, 1]);
  });

  it("is cut off at 200 KB before it is read whole, with and without Content-Length", async () => {
    const big = new Uint8Array(200 * 1024 + 1);
    big.set(png());
    const answer = { status: 413, body: { error: "picture_too_large", message: expect.any(String) } };
    expect(await call(ann, "POST", studioLogo(), big, { "Content-Length": `${big.length}` })).toEqual(answer);
    // A body without a length that would go on for 64 MB.
    let sent = 0;
    const endless = new ReadableStream({
      pull(controller) {
        if (++sent > 1000) return controller.close();
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    expect(await call(ann, "POST", appLogo(), endless)).toEqual(answer);
    expect(sent).toBeLessThan(100);
    expect([await rows(), await files()]).toEqual([[], []]);
  });

  it("can be sent 20 times an hour by one person", async () => {
    expect((await call(ann, "POST", studioLogo(), png(1, 1))).status).toBe(422); // A refused file counts too: looking at it is the work.
    for (let i = 0; i < 19; i++) await upload(ann, i % 2 ? studioLogo() : appLogo());
    expect(await call(ann, "POST", studioLogo(), png())).toEqual({ status: 429, body: { error: "too_many_pictures", message: expect.any(String) } });
    expect((await call(ann, "POST", studioLogo(), { own: 1 })).status).toBe(200); // A drawing is no upload.
    const bob = await signedIn("bob@scoreroost.test");
    await upload(bob.person, `/api/studios/${bob.actor.workspace}/logo`);
    await forgetPictures(env, { workspace: bob.actor.workspace });
  });
});

describe("who may set a logo", () => {
  it("lets the owner and an admin, and tells a stranger of no studio and no app", async () => {
    const eve = await signedIn("eve@scoreroost.test");
    const answers = async (who: Person) => {
      const all = [];
      for (const path of [studioLogo(), appLogo()]) for (const method of ["POST", "DELETE"]) all.push(await call(who, method, path, method === "POST" ? png() : undefined).then(({ status, body }) => body.error ?? status));
      return all;
    };
    expect(await answers(eve.person)).toEqual(["no_workspace", "no_workspace", "no_app", "no_app"]);
    for (const role of ["viewer", "member"]) {
      await join(eve.actor, role);
      expect(await answers(eve.person), role).toEqual(Array(4).fill("not_allowed"));
    }
    expect([await rows(), await files()]).toEqual([[], []]);
    await join(eve.actor, "admin");
    expect(await answers(eve.person)).toEqual([200, 200, 200, 200]);
    for (const path of [studioLogo(), appLogo()]) {
      expect((await worker(`${SITE}${path}`, { method: "POST", headers: fromPage, body: png() })).status).toBe(401);
      expect((await ann.open(path, { method: "POST", headers: { Origin: "https://evil.test", "Sec-Fetch-Mode": "cors" }, body: png() })).status).toBe(403);
    }
  });

  it("only takes away in a studio that closes, and nothing in a frozen one", async () => {
    const [studio, own] = [await upload(ann, studioLogo()), await upload(ann, appLogo())];
    await run("UPDATE workspace SET state = 'closing'");
    for (const path of [studioLogo(), appLogo()]) {
      expect((await call(ann, "POST", path, png())).body.error).toBe("studio_closing");
      expect((await call(ann, "POST", path, { own: 1 })).body.error).toBe("studio_closing");
    }
    for (const address of [studio, own]) expect((await worker(`${SITE}${address}`)).status).toBe(200);
    await run("UPDATE workspace SET frozen = 1");
    for (const path of [studioLogo(), appLogo()]) for (const method of ["POST", "DELETE"]) expect((await call(ann, method, path, method === "POST" ? png() : undefined)).body.error).toBe("studio_frozen");
    for (const address of [studio, own]) expect((await worker(`${SITE}${address}`)).status).toBe(404);
    expect(await seen(ann)).toMatchObject({ workspaces: [{ logo: null }], apps: [{ logo: null }] });
    await run("UPDATE workspace SET frozen = NULL");
    for (const path of [studioLogo(), appLogo()]) expect(await call(ann, "DELETE", path)).toEqual({ status: 200, body: { logo: null } });
    expect([await rows(), await files()]).toEqual([[], []]);
  });

  it("changes nothing on a suspended app but takes away, and a test app shows the logo of its live app", async () => {
    const own = await upload(ann, appLogo());
    const test = await createTestApp(env, actor, (await first<any>("SELECT * FROM app WHERE id = ?", app))!);
    const id = (test as { id: string }).id;
    expect((await seen(ann)).apps).toMatchObject([{ id: app, logo: own }, { id, test_of: app, logo: own }]);
    expect(await (await ann.open(`/api/apps/${id}`)).json()).toMatchObject({ logo: own });
    for (const body of [png(), { own: 1 }]) expect((await call(ann, "POST", appLogo(id), body)).body.error).toBe("test_app_logo");
    await call(ann, "POST", appLogo(), { own: 4 });
    expect((await seen(ann)).apps).toMatchObject([{ logo: "own:4" }, { logo: "own:4" }]);
    const again = await upload(ann, appLogo());
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", app);
    expect((await worker(`${SITE}${again}`)).status).toBe(404);
    expect((await seen(ann)).apps).toMatchObject([{ logo: null }, { logo: null }]); // So no page asks for it.
    expect(await (await ann.open(`/api/apps/${app}`)).json()).toMatchObject({ logo: null });
    expect((await call(ann, "POST", appLogo(), png())).body.error).toBe("suspended");
    expect((await call(ann, "DELETE", appLogo())).status).toBe(200);
    await deleteApp(env, (await first<any>("SELECT * FROM app WHERE id = ?", id))!);
  });
});

/** Runs `then` when the file of an upload is about to be stored: its row is there, and the logo is not yet. */
const beforeStoring = (then: (call: number) => unknown) => {
  const put = env.FILES.put.bind(env.FILES);
  let calls = 0;
  vi.spyOn(env.FILES, "put").mockImplementation(async (...args: Parameters<R2Bucket["put"]>) => {
    await then(++calls);
    return put(...args);
  });
};

describe("changes that meet or stop half way", () => {
  it("leaves one logo and nothing else after two uploads at once", async () => {
    await upload(ann, studioLogo());
    let go: () => void;
    const both = new Promise<void>((resolve) => (go = resolve));
    beforeStoring((n) => (n === 2 ? go() : both)); // Both have their rows before either sets the logo.
    const logos = await Promise.all([upload(ann, studioLogo()), upload(ann, studioLogo(), webp())]);
    const logo = (await logoIn("workspace", actor.workspace))!;
    expect(logos.map(idIn)).toContain(logo);
    expect((await rows()).map((key) => key.replace(/\.\w+$/, ""))).toEqual([`studios/${actor.workspace}/logo/${logo}`]);
    expect(await files()).toEqual(await rows());
  });

  it("keeps the old logo when the file is not stored, and takes the row that was left with a later change", async () => {
    const old = await upload(ann, studioLogo());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(env.FILES, "put").mockRejectedValueOnce(new Error("R2 did not answer"));
    expect((await call(ann, "POST", studioLogo(), png())).status).toBe(500);
    expect([await logoIn("workspace", actor.workspace), (await rows()).length, (await files()).length]).toEqual([idIn(old), 2, 1]);
    await upload(ann, studioLogo());
    expect(await rows()).toHaveLength(2); // It may still be on its way in.
    await run("UPDATE picture SET created = created - 3600001");
    await upload(ann, studioLogo());
    expect([(await rows()).length, (await files()).length]).toEqual([1, 1]);
    // Taking the logo away takes all of it at once.
    vi.spyOn(env.FILES, "put").mockRejectedValueOnce(new Error("R2 did not answer"));
    await call(ann, "POST", studioLogo(), png());
    await call(ann, "DELETE", studioLogo());
    expect([await rows(), await files()]).toEqual([[], []]);
  });

  it("answers with the new logo when the old file cannot be removed, and removes it later", async () => {
    await upload(ann, appLogo());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(env.FILES, "delete").mockRejectedValueOnce(new Error("R2 did not answer"));
    const fresh = await upload(ann, appLogo());
    expect([await logoIn("app", app), (await rows()).length, (await files()).length]).toEqual([idIn(fresh), 2, 2]);
    await call(ann, "DELETE", appLogo());
    expect([await rows(), await files()]).toEqual([[], []]);
  });

  it("sets nothing when the right, the studio or the app goes while the file is stored", async () => {
    const fay = await signedIn("fay@scoreroost.test");
    for (const [change, path] of [
      [() => join(fay.actor, "member"), studioLogo()],
      [() => join(fay.actor, "member"), appLogo()],
      [() => run("UPDATE workspace SET state = 'closing'"), studioLogo()],
      [() => run("UPDATE app SET status = 'deleting' WHERE id = ?", app), appLogo()],
      [() => forgetPictures(env, { workspace: actor.workspace }), studioLogo()],
    ] as const) {
      await join(fay.actor, "admin");
      await run("UPDATE workspace SET state = 'active'");
      beforeStoring(change);
      expect((await call(fay.person, "POST", path, png())).body.error).toBe("not_allowed");
      vi.restoreAllMocks();
      expect([await rows(), await files()]).toEqual([[], []]);
    }
    expect([await logoIn("workspace", actor.workspace), await logoIn("app", app)]).toEqual([null, null]);
  });

  it("leaves no file of an app that is deleted while its picture or screenshot is stored", async () => {
    // Before the deletion lists the files, after it, and between the two, where the row is still there.
    const deletions = [(id: string) => deleteApp(env, { id, workspace: actor.workspace, jurisdiction: "eu" } as Parameters<typeof deleteApp>[1]), (id: string) => run("UPDATE app SET status = 'deleting' WHERE id = ?", id)];
    for (const [i, goes] of deletions.entries())
      for (const [kind, file] of [["pictures/icon", png()], ["profile/screenshots/wide", png(SHOTS.wide.width, SHOTS.wide.height)]] as const) {
        const { id } = (await createApp(env.DB, actor, `Going ${i} ${kind}`))!;
        beforeStoring(() => goes(id));
        expect((await call(ann, "POST", `/api/apps/${id}/${kind}`, file)).body.error, kind).toBe("not_allowed");
        vi.restoreAllMocks();
        expect((await files()).filter((key) => key.includes(id))).toEqual([]);
        expect(await first("SELECT count(*) AS n FROM picture WHERE app = ?", id)).toEqual({ n: 0 });
        await run("DELETE FROM app WHERE id = ?", id);
      }
  });
});

describe("the address of a picture", () => {
  it("answers anybody with headers that let nothing run, and knows its tag", async () => {
    const address = await upload(ann, studioLogo(), jpeg());
    const etag = `"${idIn(address)}"`;
    const headers = {
      "access-control-allow-origin": "*",
      "content-type": "image/jpeg",
      "content-disposition": 'inline; filename="picture.jpeg"',
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "cache-control": "public, max-age=3600",
      "content-length": `${jpeg().length}`,
      etag,
    };
    const got = await worker(`${SITE}${address}`);
    expect([got.status, Object.fromEntries(got.headers)]).toEqual([200, headers]);
    await got.arrayBuffer();
    const head = await worker(`${SITE}${address}`, { method: "HEAD" });
    expect([head.status, Object.fromEntries(head.headers), await head.text()]).toEqual([200, headers, ""]);
    for (const tag of [etag, `W/${etag}`, `"other", ${etag}`])
      for (const method of ["GET", "HEAD"]) {
        const same = await worker(`${SITE}${address}`, { method, headers: { "If-None-Match": tag } });
        expect([same.status, same.headers.get("ETag"), same.headers.get("Cache-Control"), await same.text()], tag).toEqual([304, etag, "public, max-age=3600", ""]);
      }
    const other = await worker(`${SITE}${address}`, { headers: { "If-None-Match": '"other"' } });
    expect(other.status).toBe(200);
    await other.arrayBuffer();
  });

  it("is not found for a wrong form, an unknown id, a missing file or a studio that we delete", async () => {
    const address = await upload(ann, studioLogo());
    const status = async (path: string) => (await worker(`${SITE}${path}`)).status;
    const asked = vi.spyOn(env.DB, "prepare");
    for (const path of ["/picture/short", `/picture/${"a".repeat(17)}`, "/picture/aaaaaaaaaaaaaaa.", "/picture/aaaaaaaaaaaaaa%20a", "/picture/", "/picture/aaaaaaaaaaaaaaaa/x"]) expect(await status(path), path).toBe(404);
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
    const none = await worker(`${SITE}/picture/aaaaaaaaaaaaaaaa`);
    expect([none.status, none.headers.get("Cache-Control"), none.headers.get("X-Content-Type-Options")]).toEqual([404, "no-store", "nosniff"]);
    await run("UPDATE workspace SET state = 'deleting'");
    expect(await status(address)).toBe(404);
    await run("UPDATE workspace SET state = 'active'");
    expect(await status(address)).toBe(200);
    await env.FILES.delete(`studios/${actor.workspace}/logo/${idIn(address)}.png`);
    expect(await status(address)).toBe(404);
  });

  it("slows down a visitor who asks too often, before it reads anything", async () => {
    const address = await upload(ann, studioLogo());
    vi.spyOn(env.LIMIT_VISITOR, "limit").mockResolvedValue({ success: false });
    const asked = vi.spyOn(env.DB, "prepare");
    const res = await worker(`${SITE}${address}`, { headers: { "CF-Connecting-IP": "192.0.2.200" } });
    expect([res.status, res.headers.get("Retry-After"), res.headers.get("Cache-Control")]).toEqual([429, "60", "no-store"]);
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("the end of a picture", () => {
  it("goes with its app and with its studio, also a file without a row, and may go twice", async () => {
    const dan = await signedIn("dan@scoreroost.test");
    const gone = (await createApp(env.DB, dan.actor, "Gone"))!;
    const stays = (await createApp(env.DB, dan.actor, "Stays"))!;
    const kept = await upload(ann, studioLogo());
    for (const path of [`/api/studios/${dan.actor.workspace}/logo`, appLogo(gone.id), appLogo(stays.id)]) await upload(dan.person, path);
    const of = async (workspace: string) => [(await rows()).filter((key) => key.startsWith(`studios/${workspace}/`)).length, (await files()).filter((key) => key.startsWith(`studios/${workspace}/`)).length];
    expect(await of(dan.actor.workspace)).toEqual([3, 3]);
    // Folders that a person understands.
    expect((await files()).filter((key) => key.startsWith(`studios/${dan.actor.workspace}/`)).map((key) => key.split("/").slice(2, -1).join("/")).sort()).toEqual(["logo", `apps/${gone.id}/logo`, `apps/${stays.id}/logo`].sort());
    expect([gone.id, stays.id, dan.actor.workspace].every((id) => /^[\w-]{16}$/.test(id))).toBe(true);
    await env.FILES.put(`studios/${dan.actor.workspace}/apps/${gone.id}/icons/no-row-knows-this.png`, "x");

    await deleteApp(env, gone);
    expect(await of(dan.actor.workspace)).toEqual([2, 2]);
    await forgetPictures(env, { workspace: dan.actor.workspace, app: stays.id });
    await forgetPictures(env, { workspace: dan.actor.workspace, app: stays.id });
    expect(await of(dan.actor.workspace)).toEqual([1, 1]);

    await upload(dan.person, appLogo(stays.id));
    await env.FILES.put(`studios/${dan.actor.workspace}/logo/no-row-knows-this.png`, "x");
    await env.FILES.put(`studios/${dan.actor.workspace}more/other`, "x"); // Another folder.
    await deleteStudio(env, dan.actor.workspace);
    await forgetPictures(env, { workspace: dan.actor.workspace });
    expect([await rows(), await files()]).toEqual([[`studios/${actor.workspace}/logo/${idIn(kept)}.png`], [`studios/${actor.workspace}/logo/${idIn(kept)}.png`, `studios/${dan.actor.workspace}more/other`].sort()]);
    await env.FILES.delete(`studios/${dan.actor.workspace}more/other`);
  });

  it("can be taken down by the desk, which hears which studio it was", async () => {
    for (const [path, table, id] of [[studioLogo(), "workspace", actor.workspace], [appLogo(), "app", app]] as const) {
      const address = await upload(ann, path);
      expect(await takeDown(env, idIn(address))).toBe(actor.workspace);
      expect([await logoIn(table, id), await rows(), await files()]).toEqual([null, [], []]);
      expect((await worker(`${SITE}${address}`)).status).toBe(404);
      expect(await takeDown(env, idIn(address))).toBe(null);
    }
  });

  it("is in the person's copy of their data, and its row is in our copy", async () => {
    const gil = await signedIn("gil@scoreroost.test");
    await join(gil.actor, "admin");
    const hers = idIn(await upload(ann, studioLogo()));
    const his = idIn(await upload(gil.person, appLogo()));
    const copyOf = async (who: Person) => ((await (await who.open("/api/account/copy")).json()) as any).pictures;
    const line = (id: string, of: string | null, made_by_you: number) => ({ id, workspace: actor.workspace, app: of, kind: "logo", type: "image/png", bytes: png().length, created: expect.any(Number), made_by_you });
    expect((await copyOf(ann)).sort((a: any, b: any) => (a.app === null ? -1 : 1) - (b.app === null ? -1 : 1))).toEqual([line(hers, null, 1), line(his, app, 0)]);
    expect(await copyOf(gil.person)).toEqual([line(his, app, 1)]); // Not the one that he only sees.

    await env.BACKUPS.delete(`database/${dateOf(Date.now())}.json`);
    await backUp(env, Date.now());
    const copy = (await (await env.BACKUPS.get(`database/${dateOf(Date.now())}.json`))!.json()) as any;
    expect(copy.picture.map(({ id }: { id: string }) => id).sort()).toEqual([hers, his].sort());
    expect(copy.workspace.find(({ id }: { id: string }) => id === actor.workspace).logo).toBe(hers);
    expect(copy.app.find(({ id }: { id: string }) => id === app).logo).toBe(his);
  });
});
