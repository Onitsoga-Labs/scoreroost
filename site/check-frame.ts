import { checkIn } from "./check";

/* The page /list/v1/check (site/list.ts), in a frame of a copy. worker/website.ts says what it posts, and that never changes. The page around it gives its own origin after the `#`, and nobody else gets a token. */

const to = location.hash.slice(1);
const box = document.getElementById("check");
if (parent !== window && /^https?:\/\/[^/]+$/.test(to)) {
  const say = (said: object) => parent.postMessage(said, to);
  if (!box) say({ list: "closed" });
  else {
    say({ list: "here" });
    const token = await checkIn(box, "list").take();
    say(token ? { token } : { list: token === null ? "blocked" : "robot" });
  }
}
