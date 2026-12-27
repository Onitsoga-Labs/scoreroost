/**
 * What `wrangler types` cannot tell. The settings of the public copy are empty in wrangler.jsonc, because the form of Cloudflare's deploy button shows each one as a field: scripts/button.ts and scripts/install.ts fill them in.
 * SETUP_PASSWORD is a secret that only a copy from that button has: worker/setup-password.ts.
 * AI is missing in a copy whose owner took the binding out of wrangler.jsonc, whatever the generated type says: ask `hasModel` of worker/clef.ts.
 */
interface __BaseEnv_Env {
  AUTH_ORIGIN: string;
  MCP_URL: string;
  MAIL_FROM: string;
  PLAYER_MAIL_FROM: string;
  SIGN_IN: string;
  ACCESS_TEAM: string;
  ACCESS_AUD: string;
  SETUP_PASSWORD?: string;
}
