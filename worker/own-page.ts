const OWN = /^\/(app|ops|connect|invite)([/?]|$)/;
/** The page to open after a sign-in, for the browser and for the Worker. Only one of ours, or the apps: "//evil.test" and "/\evil.test" are other sites, and "/app/../auth" is no page. */
export function ownPage(path: string | null) {
  if (!path || !OWN.test(path)) return "/app";
  const { pathname, search, hash } = new URL(path, "https://own.invalid"); // As a browser reads it.
  return OWN.test(pathname) ? pathname + search + hash : "/app";
}
