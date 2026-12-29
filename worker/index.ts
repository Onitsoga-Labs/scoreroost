import { app } from "./app";
import { JOBS, type Job, runJob } from "./jobs";
import { countJob, countRequest } from "./meter";

export { AppObject } from "./app-object";
export { LiveRoom } from "./live-room";
export { MatchLine } from "./match-line";
export { ModuleRoom } from "./module-room";
export { PublicBoards } from "./public";

export default {
  fetch: (request, env, ctx) => countRequest(request, env, ctx, (env, ctx) => app.fetch(request, env, ctx)),
  async scheduled(event, env) {
    const failed: string[] = [];
    await countJob(env, async (env) => {
      for (const job of Object.keys(JOBS) as Job[]) if (JOBS[job].cron === event.cron && !(await runJob(env, job, event.scheduledTime))) failed.push(job);
    });
    if (failed.length) throw new Error(`Failed: ${failed}`); // So that Cloudflare shows the run as failed too.
  },
} satisfies ExportedHandler<Env>;
