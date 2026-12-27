import { withEnv } from "cloudflare:workers";
import { type Spent, spend } from "./guard";
import { report } from "./report";

/**
 * Counts what we use outside the apps: requests of the Worker, D1 and R2. worker/guard.ts holds it against the limits.
 * To count each call would cost a D1 write for each one. So one request of 100 runs with an `env` that counts, and stands for all of them. A job of the cron always does.
 * Not counted: what it reads to make the marks of the limits again (`judge`), D1 through `raw()` and `exec()`, which say no numbers, what a download reads after its answer has begun, and the few reads of an app's own alarm.
 */
const SAMPLE = 100;
/** A field, so that a test can say it. */
export const meter = { lucky: () => Math.random() * SAMPLE < 1 };

type Add = (what: keyof Spent, n: number, studio?: string) => void;
/** Under this name an `env` that counts holds its counter. */
const ADD = Symbol("add");
/** One more request of the Worker, for a call to an entry point of our own. Cloudflare bills it, also when its cache answers. */
export const oneMore = (env: Env) => (env as { [ADD]?: Add })[ADD]?.("worker_requests", 1);

function countD1(db: D1Database, add: Add): D1Database {
  const inside = new WeakMap<object, D1PreparedStatement>(); // `batch` takes only the statements of D1 itself.
  const noted = <Result extends { meta: D1Meta }>(result: Result) => {
    add("d1_read", result.meta.rows_read ?? 0);
    add("d1_written", result.meta.rows_written ?? 0);
    return result;
  };
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const mine = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      run: async () => noted(await statement.run()),
      all: async () => noted(await statement.all()),
      // `first` of D1 says no numbers. It too runs the whole query and keeps one row.
      first: async (column?: string) => {
        const [row] = noted(await statement.all<Record<string, unknown>>()).results;
        if (!row || column === undefined) return row ?? null;
        if (!(column in row)) throw new Error("D1_COLUMN_NOTFOUND: Column not found");
        return row[column];
      },
      raw: (options?: { columnNames?: false }) => statement.raw(options),
    } as unknown as D1PreparedStatement;
    inside.set(mine, statement);
    return mine;
  };
  return {
    prepare: (query: string) => wrap(db.prepare(query)),
    batch: async (all: D1PreparedStatement[]) => (await db.batch(all.map((one) => inside.get(one) ?? one))).map(noted),
    exec: (query: string) => db.exec(query),
  } as unknown as D1Database;
}

/** The calls that R2 bills. To delete is free. */
const R2: Record<string, "r2_a" | "r2_b"> = { put: "r2_a", list: "r2_a", createMultipartUpload: "r2_a", uploadPart: "r2_a", complete: "r2_a", get: "r2_b", head: "r2_b" };
/** `studioOf`: whose read it is, from the name of the file. In `FILES` that is `studios/<studio>/…`: `keyOf` in worker/pictures.ts. */
const countR2 = <Bucket extends R2Bucket | R2MultipartUpload>(bucket: Bucket, add: Add, studioOf?: (key: string) => string): Bucket =>
  new Proxy(bucket, {
    get(to, name) {
      const own = Reflect.get(to, name, to) as unknown;
      if (typeof own !== "function") return own;
      return (...given: unknown[]) => {
        const kind = R2[String(name)];
        if (kind) add(kind, 1, kind === "r2_b" ? studioOf?.(String(given[0])) : undefined);
        const said = own.apply(to, given) as unknown;
        return name === "createMultipartUpload" ? (said as Promise<R2MultipartUpload>).then((upload) => countR2(upload, add)) : said;
      };
    },
  });

const save = (env: Env, by: Map<string, Spent>) => spend(env.DB, by).catch((error: Error) => report({ event: "use_not_counted", name: error.name, message: error.message }));

/** Runs `run` with an `env` that counts. It also reaches every module that imports `env`. `after` waits for the work that goes on behind the answer. What was used counts `times` over. */
async function counted<Result>(env: Env, times: number, requests: number, run: (env: Env) => Promise<Result>, after: (work: Promise<unknown>) => unknown, late: () => Promise<unknown> = async () => {}) {
  const by = new Map<string, Spent>();
  const add: Add = (what, n, studio = "") => {
    const spent = by.get(studio) ?? by.set(studio, {}).get(studio)!;
    spent[what] = (spent[what] ?? 0) + n * times;
  };
  add("worker_requests", requests);
  const mine = { ...env, DB: countD1(env.DB, add), BACKUPS: countR2(env.BACKUPS, add), FILES: countR2(env.FILES, add, (key) => key.split("/")[1]!), [ADD]: add } as Env;
  try {
    return (await withEnv(mine, () => run(mine))) as Result;
  } finally {
    await after(
      late()
        .then(() => save(env, by)),
    );
  }
}

/** Work that somebody starts by hand, as large as a job: a job, a restore, and the deletion of an app, a studio or an account. Its database and files never stand for those of 100 requests: `countJob` counts them once. The request itself does, also when it is refused. */
const BY_HAND = /^(POST \/api\/ops\/(jobs\/|apps\/[^/]+\/restore$)|DELETE \/api\/(account|(ops\/)?studios\/[^/]+|ops\/people\/[^/]+|apps\/[^/]+)$)/;
/** One request of a visitor. */
export async function countRequest(request: Request, env: Env, ctx: ExecutionContext, run: (env: Env, ctx: ExecutionContext) => Response | Promise<Response>): Promise<Response> {
  if (!meter.lucky()) return run(env, ctx);
  if (BY_HAND.test(`${request.method} ${new URL(request.url).pathname}`)) {
    ctx.waitUntil(save(env, new Map([["", { worker_requests: SAMPLE }]])));
    return run(env, ctx);
  }
  const held: Promise<unknown>[] = [];
  const mine = {
    waitUntil: (work: Promise<unknown>) => (held.push(work), ctx.waitUntil(work)),
    passThroughOnException: () => ctx.passThroughOnException(),
    props: ctx.props,
  } as unknown as ExecutionContext;
  const late = async () => {
    for (let n = -1; n < held.length; ) {
      n = held.length;
      await Promise.allSettled(held);
    }
  };
  return counted(env, SAMPLE, 1, async (env) => run(env, mine), (work) => ctx.waitUntil(work), late);
}
/** A run of the cron: always, because the copy of the night is one of a kind. */
export const countJob = <Result>(env: Env, run: (env: Env) => Promise<Result>) => counted(env, 1, 1, run, (work) => work);
/** What an app's object does in D1 when it reports. */
export const countReport = <Result>(env: Env, run: (env: Env) => Promise<Result>) => (meter.lucky() ? counted(env, SAMPLE, 0, run, (work) => work) : run(env));
