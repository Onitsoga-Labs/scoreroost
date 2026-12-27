// The score card: the egg runs along its wire to its place, and the picture is saved as a PNG or handed to the phone.
// The browser draws it: each shape of the SVG goes onto a canvas, with the fonts of this page. Nothing is sent anywhere.
const cards = [...document.querySelectorAll(".card")];
const act = document.querySelector(".act");

/** The card that is chosen, which is the one on the screen. */
const chosen = () => document.querySelector(`.card.${document.querySelector('input[name="size"]:checked').value}`);

/** A token of the style sheet, such as "480ms linear(...)", for element.animate. With less motion its time is 0. */
function time(token) {
  const [first, ...rest] = getComputedStyle(document.documentElement).getPropertyValue(token).trim().split(" ");
  return { duration: parseFloat(first), easing: rest.join(" ") };
}

/** The egg runs from the last place to its own, and rocks once when it stands. It ends where the server drew it. */
function arrive(card) {
  const egg = card.querySelector(".you");
  const [x0, y0, , bend, x1, y1] = card.querySelector(".wire").getAttribute("d").match(/[\d.]+/g).map(Number);
  const x = Number(/-?[\d.]+/.exec(egg.getAttribute("transform"))[0]);
  const to = (x - x0) / (x1 - x0);
  const at = (t, turn) => {
    const s = 1 - t;
    const slope = (Math.atan2(2 * s * (bend - y0) + 2 * t * (y1 - bend), x1 - x0) * 180) / Math.PI;
    return { transform: `translate(${x0 + (x1 - x0) * t}px, ${s * s * y0 + 2 * t * s * bend + t * t * y1}px) rotate(${slope + turn}deg)` };
  };
  const run = time("--trail");
  if (!run.duration || !egg.animate) return;
  egg.getAnimations().forEach((one) => one.cancel());
  // It leans into the run.
  egg.animate(Array.from({ length: 25 }, (_, i) => at((to * i) / 24, to ? 10 * (1 - i / 24) : 0)), run);
  egg.animate([at(to, 9), at(to, 0)], { ...time("--ring"), delay: run.duration });
}

/** A gradient of the card, or the color as it is. */
function paint(pen, card, value) {
  const id = /^url\(#(.+)\)$/.exec(value)?.[1];
  if (!id) return value;
  const it = card.querySelector(`#${id}`);
  const n = (name) => Number(it.getAttribute(name));
  const gradient = it.tagName === "radialGradient" ? pen.createRadialGradient(n("cx"), n("cy"), 0, n("cx"), n("cy"), n("r")) : pen.createLinearGradient(n("x1"), n("y1"), n("x2"), n("y2"));
  for (const stop of it.children) gradient.addColorStop(Number(stop.getAttribute("offset")), stop.getAttribute("stop-color"));
  return gradient;
}

function draw(pen, card, shape) {
  const is = (name) => shape.getAttribute(name);
  const n = (name) => Number(is(name));
  pen.save();
  const move = shape.transform.baseVal.consolidate()?.matrix;
  if (move) pen.transform(move.a, move.b, move.c, move.d, move.e, move.f);
  if (shape.tagName === "text") {
    pen.font = `${is("font-weight")} ${is("font-size")}px ${is("font-family")}`;
    if ("letterSpacing" in pen) pen.letterSpacing = `${is("letter-spacing")}px`;
    pen.textAlign = { start: "left", middle: "center", end: "right" }[is("text-anchor")];
    pen.fillStyle = is("fill");
    pen.fillText(shape.textContent, n("x"), n("y"));
  } else {
    let path = new Path2D(is("d") ?? "");
    if (shape.tagName === "rect") path.roundRect(n("x"), n("y"), n("width"), n("height"), n("rx"));
    if (shape.tagName === "line") {
      path.moveTo(n("x1"), n("y1"));
      path.lineTo(n("x2"), n("y2"));
    }
    if (is("stroke")) {
      pen.strokeStyle = paint(pen, card, is("stroke"));
      pen.lineWidth = n("stroke-width");
      pen.lineCap = is("stroke-linecap") ?? "butt";
      pen.stroke(path);
    }
    if (is("fill") !== "none" && shape.tagName !== "line") {
      pen.fillStyle = paint(pen, card, is("fill"));
      pen.fill(path);
    }
  }
  pen.restore();
}

/** The picture of one size, drawn once: a card never changes. */
const drawn = new Map();
function file(card) {
  if (!drawn.has(card)) {
    const made = (async () => {
      await document.fonts.ready;
      const [, , width, height] = card.getAttribute("viewBox").split(" ").map(Number);
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const pen = canvas.getContext("2d");
      for (const shape of card.querySelectorAll("rect, path, line, text")) draw(pen, card, shape);
      const blob = await new Promise((done) => canvas.toBlob(done));
      if (!blob) throw new Error("no picture");
      return new File([blob], card.dataset.file, { type: "image/png" });
    })();
    drawn.set(card, made);
    made.catch(() => drawn.delete(card)); // The next try starts again.
  }
  return drawn.get(card);
}

if (cards.length && act) {
  // On a narrow window the square one can be read, so it is chosen first.
  if (matchMedia("(max-width: 40rem)").matches) document.querySelector('input[value="square"]').checked = true;
  act.hidden = false;
  const save = document.getElementById("save");
  const share = document.getElementById("share");
  const word = save.querySelector("span");
  const said = document.getElementById("said");
  let later;

  /** What became of the last press: in the button, and in words below it. */
  function tell(is, label, words) {
    clearTimeout(later);
    save.classList.remove("done", "failed");
    void save.offsetWidth; // So that the same movement runs again.
    if (is) save.classList.add(is);
    word.textContent = label;
    said.textContent = words;
  }
  const back = () => tell("", "Save as picture", "");

  save.addEventListener("click", async () => {
    try {
      const picture = await file(chosen());
      const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(picture), download: picture.name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      tell("done", "Saved", "The picture is in your downloads.");
      later = setTimeout(back, 2400);
    } catch {
      tell("failed", "Try again", "The picture could not be made. The card stays on this page.");
    }
  });

  // Only a browser that can hand over a picture shows this button. The picture is ready before the press, because a share must follow it at once.
  if (navigator.canShare?.({ files: [new File([], "card.png", { type: "image/png" })] })) {
    share.hidden = false;
    const ready = () => file(chosen()).catch(() => {});
    ready();
    share.addEventListener("click", async () => {
      try {
        await navigator.share({ files: [await file(chosen())] });
        back();
      } catch (problem) {
        if (problem.name !== "AbortError") tell("", "Save as picture", "Sharing did not work. Save the picture, and send it from there.");
      }
    });
    document.querySelector(".sizes").addEventListener("change", ready);
  }

  document.querySelector(".sizes").addEventListener("change", back);
  for (const card of cards) card.addEventListener("click", () => arrive(card));
  document.fonts.ready.then(() => arrive(chosen()));
}
