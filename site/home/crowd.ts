import { nth, seeded } from "../demo";
import { light } from "./egg";
import { clamp, still } from "./string";

/* 30,000 made-up players on one wire. The camera starts at the visitor's egg and goes back until it sees everyone.
   Each egg is one quad. Its light and its spots are worked out for each pixel, so the same egg is sharp at 600 pixels and at 4. */

const PLAYERS = 30000;
const MOST = 10000;
const ROW = 0.5; // How much higher the next row stands, in widths of an egg.
const number = new Intl.NumberFormat("en-US");

const EGGS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 one; // where, row, light, seed
uniform vec2 size; uniform vec4 cam; uniform vec2 hang; uniform float grow; uniform vec2 night;
out vec2 p; out vec3 kind;
void main(){
  float t=one.x/hang.y;
  float half_=.65*grow*(.93+.14*fract(one.w*7.31));
  float px=half_*cam.y;
  vec2 at=vec2(one.x,4.*hang.x*t*(1.-t)-one.y*${ROW}-half_);
  float turn=(fract(one.w*3.77)-.5)*.3*step(grow,1.);
  p=corner*(1.+1.5/px);
  vec2 q=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*(p*vec2(.82,1.));
  vec2 pos=vec2(size.x*.5+(at.x-cam.x)*cam.y,cam.z+(at.y-cam.w)*cam.y)+q*px;
  p.x*=.82;
  // The eggs that stand high go into the dark, so that the words above them stay clear.
  kind=vec3(one.z*mix(.05,1.,smoothstep(night.x,night.y,pos.y/size.y)),one.w,px);
  gl_Position=vec4(pos.x/size.x*2.-1.,1.-pos.y/size.y*2.,0.,1.);
}`;
const LIGHT = `#version 300 es
precision highp float;
in vec2 p; in vec3 kind; out vec4 color;
uniform float lit; uniform float me; uniform vec3 shell; uniform vec3 blue;
float hash(vec3 v){v=fract(v*vec3(.1031,.1137,.0973));v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z);}
float spots(vec3 at,float many,float share,float dark){
  vec3 g=at*many,b=floor(g-.5);float skin=1.;
  for(int i=0;i<8;i++){
    vec3 c=b+vec3(i&1,(i>>1)&1,(i>>2)&1);
    float h=hash(c);
    if(h<share){
      vec3 m=c+.5+(vec3(hash(c+7.1),hash(c+3.7),hash(c+5.3))-.5)*.5;
      float r=.07+.24*fract(h*57.);
      skin*=mix(dark,1.,smoothstep(r*.72,r,length(g-m)));
    }
  }
  return skin;
}
void main(){
  float y=clamp(p.y,-1.,1.),k=1.+.17*y,a=.5776;
  float room=a*(1.-y*y)*k*k-p.x*p.x;
  float slope=a*(.17*(1.-y*y)*k-y*k*k);
  float cover=clamp(room/(2.*length(vec2(p.x,slope))+1e-3)*kind.z+.5,0.,1.);
  if(abs(p.y)>1.)cover=0.;
  if(cover<=0.)discard;
  vec3 at=vec3(p.x,y,sqrt(max(room,0.)));
  vec3 n=normalize(vec3(p.x,-slope,at.z)+1e-5);
  float moon=max(0.,(dot(n,vec3(.46,-.68,.57))+.22)/1.22);
  float shine=pow(max(0.,dot(n,vec3(.27,-.4,.88))),26.)*.16;
  float below=max(0.,n.y*.9-n.x*.3)*.1+pow(1.-n.z,3.)*.07;
  float skin=1.,near=smoothstep(8.,36.,kind.z);
  if(near>0.&&(me>.5||kind.x*lit>.04)){
    vec3 s=at+kind.y*31.;
    skin=spots(s,3.4,me>.5?.22:.5,me>.5?.66:.38);
    if(kind.z>60.)skin*=spots(s,9.,me>.5?.12:.3,me>.5?.7:.5);
    skin=mix(1.,skin,near);
  }
  float tint=fract(kind.y*13.7);
  vec3 base=me>.5?blue:shell*(.78+.46*tint);
  float day=(me>.5?.2:.07)+pow(moon,1.25)*(me>.5?.98:1.06);
  vec3 c=base*day*skin+shine+below*.5*vec3(.35,.8,1.);
  c*=me>.5?1.:kind.x*lit;
  // Without this grain the soft shades of a large egg would show steps.
  c=pow(c,vec3(.4545))+(hash(vec3(gl_FragCoord.xy,kind.y))-.5)*.012*near;
  color=vec4(c*cover,cover);
}`;
const WIRE = `#version 300 es
uniform vec2 size; uniform vec4 cam; uniform vec2 hang; uniform float thick;
out vec2 r;
void main(){
  float side=float(gl_VertexID&1);
  float sx=float(gl_VertexID>>1)/64.*size.x;
  float x=cam.x+(sx-size.x*.5)/cam.y;
  float t=x/hang.y;
  float y=cam.z+(4.*hang.x*t*(1.-t)-cam.w)*cam.y+side*thick;
  r=vec2(x,side*2.-1.);
  gl_Position=vec4(sx/size.x*2.-1.,1.-y/size.y*2.,0.,1.);
}`;
const TWIST = `#version 300 es
precision highp float;
in vec2 r; out vec4 color; uniform float thick; uniform vec3 wire;
void main(){
  float round_=sqrt(max(0.,1.-r.y*r.y));
  float strand=abs(fract(r.x*7.+r.y*.55)-.5)*2.;
  float twist=mix(1.,.45+.75*sqrt(max(0.,1.-strand*strand)),smoothstep(5.,16.,thick));
  float light=mix(1.,.22+.9*max(0.,-r.y*.75+round_*.6),smoothstep(3.,10.,thick));
  vec3 c=wire*twist*light;
  color=vec4(pow(c,vec3(.4545)),1.);
}`;

/** Scores around two middles, as a game with many beginners and some who stay. Always the same ones. */
function madeUp() {
  const next = seeded(11);
  const about = (middle: number, wide: number) => middle + (next() + next() + next() + next() - 2) * 1.73 * wide;
  return Uint16Array.from({ length: PLAYERS }, () => {
    const which = next();
    const score = which < 0.76 ? about(6150, 1500) : which < 0.92 ? about(3000, 640) : next() * MOST;
    return Math.round(Math.min(Math.abs(score), 2 * MOST - 2 - score)); // What falls over an end comes back.
  }).sort();
}

const section = document.getElementById("crowd")!;
const view = section.querySelector<HTMLElement>(".view")!;
const input = document.getElementById("mine") as HTMLInputElement;
const big = document.getElementById("place")!;
const small = document.getElementById("place-of")!;
const tag = section.querySelector<HTMLElement>(".tag")!;
const canvas = view.querySelector("canvas")!;

const scores = madeUp();
/** How many have a score below this one. */
function below(score: number) {
  let [low, high] = [0, PLAYERS];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (scores[middle]! < score) low = middle + 1;
    else high = middle;
  }
  return low;
}
const placeOf = (score: number) => 1 + PLAYERS - below(score + 1);

let [w, h, d] = [0, 0, 1];
let columns = 0;
let room = 0; // From the end of the words to the wire, in pixels.
let instances = 0;
type View = { x: number; scale: number; line: number; lift: number; hang: number; lit: number; grow: number; mine: number; night: [number, number] };
let paint: ((view: View) => void) | null = null;

/** One line for each egg: its column, its row, its light and its own number. The last rows come first, so that the front covers them. */
function arrange() {
  const high = new Uint16Array(columns + 1);
  const rows = new Uint16Array(PLAYERS);
  const stands = new Uint16Array(PLAYERS);
  // Not in the order of their scores, or each column would show its best ones on top.
  const turn = (i: number) => (i * 7919) % PLAYERS;
  for (let i = 0; i < PLAYERS; i++) {
    // An egg rolls to the lowest place close to its score, so the crowd is a hill and has no towers.
    const home = Math.min(columns - 1, Math.floor((scores[turn(i)]! / MOST) * columns));
    let best = home;
    for (const step of [1, -1, 2, -2, 3, -3]) if (home + step >= 0 && home + step < columns && high[home + step]! < high[best]!) best = home + step;
    stands[i] = best;
    rows[i] = high[best]!++;
  }
  const most = high.reduce((a, b) => Math.max(a, b));
  const starts = new Uint32Array(most + 2);
  for (const row of rows) starts[most - row + 1]!++;
  for (let i = 1; i < starts.length; i++) starts[i]! += starts[i - 1]!;
  const data = new Float32Array(PLAYERS * 4);
  const chance = seeded(5);
  for (let i = 0; i < PLAYERS; i++) {
    const at = 4 * starts[most - rows[i]!]!++;
    const c = stands[i]!;
    const own = chance();
    const up = rows[i]! / Math.max(12, high[c]!);
    // The light reaches the ridge first.
    data.set([c + 0.5 + (rows[i] ? (own - 0.5) * 0.9 : 0), rows[i]!, 0.26 + 0.94 * up ** 2.4, own], at);
  }
  return data;
}

function withGL(gl: WebGL2RenderingContext) {
  const program = (vertex: string, fragment: string) => {
    const it = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(it, shader);
    }
    gl.linkProgram(it);
    if (!gl.getProgramParameter(it, gl.LINK_STATUS)) throw new Error("The shaders do not fit.");
    const at = Object.fromEntries(["size", "cam", "hang", "grow", "night", "lit", "me", "thick", "shell", "blue", "wire"].map((name) => [name, gl.getUniformLocation(it, name)]));
    gl.useProgram(it);
    gl.uniform3fv(at.shell!, light("--shell"));
    gl.uniform3fv(at.blue!, light("--egg"));
    gl.uniform3fv(at.wire!, light("--wire"));
    return { it, at };
  };
  const eggs = program(EGGS, LIGHT);
  const wire = program(WIRE, TWIST);
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const list = gl.createBuffer();
  gl.vertexAttribDivisor(1, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  return ({ x, scale, line, lift, hang, lit, grow, mine, night }: View) => {
    if (instances !== columns) {
      instances = columns;
      gl.bindBuffer(gl.ARRAY_BUFFER, list);
      gl.bufferData(gl.ARRAY_BUFFER, arrange(), gl.STATIC_DRAW);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const set = ({ it, at }: ReturnType<typeof program>) => {
      gl.useProgram(it);
      gl.uniform2f(at.size!, canvas.width, canvas.height);
      gl.uniform4f(at.cam!, x, scale, line, lift);
      gl.uniform2f(at.hang!, hang, columns);
    };
    set(wire);
    gl.uniform1f(wire.at.thick!, Math.max(1.6 * d, 0.075 * scale));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 130);
    set(eggs);
    gl.uniform1f(eggs.at.lit!, lit);
    gl.uniform2f(eggs.at.night!, ...night);
    gl.uniform1f(eggs.at.me!, 0);
    gl.uniform1f(eggs.at.grow!, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, list);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, PLAYERS);
    // The visitor's egg, from one set of numbers instead of the list.
    gl.disableVertexAttribArray(1);
    gl.vertexAttrib4f(1, mine, 0, 1, 0.42);
    gl.uniform1f(eggs.at.me!, 1);
    gl.uniform1f(eggs.at.grow!, grow);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
  };
}

/* The camera. */

let score = Number(input.value);
let shown = score; // The egg runs after the thumb.
let far = 0;
let id = 0;
let seen = false;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
/** Without the picture, or with less motion, everybody is in view from the start. */
const whole = () => still.matches || !paint;

function look() {
  const t = ease(clamp((far - 0.08) / 0.76));
  const wide = (w - 44) / columns;
  const close = Math.min(0.42 * h, (w < 700 ? 0.5 : 0.34) * w, room * 0.74);
  const scale = close * (wide / close) ** t;
  const mine = (shown / MOST) * columns;
  const line = 0.84 * h;
  const hang = (0.035 * h) / wide;
  const own = 4 * hang * (mine / columns) * (1 - mine / columns);
  const sx = mix((w < 700 ? 0.5 : 0.68) * w, 22 + mine * wide, t);
  const x = mine - (sx - w / 2) / scale;
  const lift = own - (own * wide * t) / scale;
  const [dark, clear] = (w < 700 ? [0.36, 0.64] : [0.22, 0.56]).map((edge) => edge * (1 - t ** 4)) as [number, number];
  paint?.({ x, scale: scale * d, line: line * d, lift, hang, lit: mix(0.1, 1, t ** 0.7), grow: Math.max(1, 34 / (1.3 * scale)), mine, night: [dark, clear] });

  // The words count what is in view, until the whole wire is.
  const done = t > 0.985;
  if (done) {
    big.textContent = nth(placeOf(score));
    small.textContent = `of ${number.format(PLAYERS + 1)}, with ${number.format(score)} points`;
  } else {
    const [left, right] = [0, w].map((px) => clamp(((x + (px - w / 2) / scale) / columns) * MOST, 0, MOST)) as [number, number];
    big.textContent = number.format(t === 0 ? 1 : below(Math.ceil(right)) - below(Math.floor(left)) + 1);
    small.textContent = t === 0 ? "player, and it's you" : `players between ${number.format(Math.round(left))} and ${number.format(Math.round(right))} points`;
  }
  section.classList.toggle("all", done);
  tag.style.transform = `translate(${clamp(sx - tag.offsetWidth / 2, 8, w - tag.offsetWidth - 8).toFixed(1)}px, ${(line + (own - lift) * scale + Math.max(10, 0.09 * scale)).toFixed(1)}px)`;
}

const goal = () => {
  if (whole()) return 1;
  const { top, height } = section.getBoundingClientRect();
  return clamp(-top / (height - h));
};
let last = 0;
let slow = 0;
function tick(now: number) {
  // A device that cannot follow gets fewer pixels, once.
  slow = now - last > 26 && now - last < 200 ? slow + 1 : 0;
  last = now;
  if (slow > 8 && d > 1) {
    d = 1;
    [canvas.width, canvas.height] = [Math.round(w), Math.round(h)];
  }
  const to = goal();
  far = whole() || Math.abs(to - far) < 0.0004 ? to : far + (to - far) * 0.2;
  shown = still.matches || Math.abs(score - shown) < 2 ? score : shown + (score - shown) * 0.35;
  look();
  id = seen && (far !== to || shown !== score) ? requestAnimationFrame(tick) : 0;
}
const wake = () => {
  if (!id && seen && w) id = requestAnimationFrame(tick);
};

function size() {
  const box = view.getBoundingClientRect();
  if (!box.width || (box.width === w && Math.abs(box.height - h) < 1)) return;
  [w, h, d] = [box.width, box.height, Math.min(1.75, devicePixelRatio || 1)];
  canvas.width = Math.round(w * d);
  canvas.height = Math.round(h * d);
  // So many columns that the highest of them ends at a fixed share of the window.
  const words = view.querySelector(".over")!.getBoundingClientRect().bottom - box.top;
  room = 0.84 * h - words;
  const share = Math.min(w < 700 ? 0.29 : 0.41, (room - 12) / h);
  // No egg behind the words.
  canvas.style.maskImage = `linear-gradient(transparent ${words.toFixed()}px, black ${(words + 28).toFixed()}px)`;
  columns = Math.max(1, Math.round(Math.sqrt((0.76 * 6.67 * ROW * PLAYERS * (w - 44)) / (2.507 * share * h))));
  far = goal();
  wake();
}

/** Without WebGL 2 the slider and the place still work, on a plain line. */
function plain() {
  paint = null;
  section.classList.add("plain");
  wake();
}
canvas.addEventListener("webglcontextlost", plain);
try {
  paint = withGL(canvas.getContext("webgl2", { antialias: false })!);
} catch {
  plain();
}
for (const part of section.querySelectorAll<HTMLElement>("[hidden]")) part.hidden = false;
new ResizeObserver(size).observe(view);
document.fonts.ready.then(() => {
  w = 0; // The words may have another height now.
  size();
});
new IntersectionObserver(([entry]) => {
  seen = entry!.isIntersecting;
  wake();
}).observe(section);
addEventListener("scroll", wake, { passive: true });
still.addEventListener("change", wake);

const say = () => input.setAttribute("aria-valuetext", `${number.format(score)} points, rank ${number.format(placeOf(score))} of ${number.format(PLAYERS + 1)}`);
input.oninput = () => {
  score = Number(input.value);
  say();
  wake();
};
// With the keyboard, the wire comes into view as soon as its control has the focus.
input.onfocus = () => {
  if (!section.classList.contains("all") && !whole()) scrollTo({ top: scrollY + section.getBoundingClientRect().bottom - h - 2, behavior: "instant" });
};
say();
