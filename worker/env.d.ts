/**
 * What `wrangler types` cannot tell. wrangler.app.jsonc of the public copy names no settings: scripts/button.ts and scripts/install.ts fill them in.
 * SETUP_PASSWORD is a secret that only a copy from that button has: worker/setup-password.ts.
 * LOADER runs the rules of a developer: worker/rules-module.ts. It needs Workers Paid, so only a copy whose owner turned it on has it.
 * AI is missing in a copy whose owner took the binding out of wrangler.app.jsonc, whatever the generated type says: ask `hasModel` of worker/clef.ts.
 */
interface __BaseEnv_Env {
  AUTH_ORIGIN: string;
  MCP_URL: string;
  MAIL_FROM: string;
  SIGN_IN: string;
  ACCESS_TEAM: string;
  ACCESS_AUD: string;
  SETUP_PASSWORD?: string;
  LOADER?: WorkerLoader;
}
