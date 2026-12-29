/*
 * A page without a browser. The hooks of React are stood in for, so a test can call a component as a function, press what it drew,
 * and look again. A test file gives these to the pages with vi.mock("react", ...). Nothing is drawn: it reads the elements.
 */

// A page that goes to a part watches the size of the page for some seconds. Nothing has a size here.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} disconnect() {} };

type Slot = { value?: unknown; deps?: unknown[]; cleanup?: void | (() => void) };
type Mount = { slots: Slot[]; at: number; effects: (() => void)[]; queued: boolean; draw: () => void };
let now: Mount;

const slot = (first: () => unknown) => (now.slots[now.at++] ??= { value: first() });
function useState<T>(first: T | (() => T)) {
  const mine = now;
  const own = slot(() => (typeof first === "function" ? (first as () => T)() : first));
  const set = (to: T | ((old: T) => T)) => {
    const next = typeof to === "function" ? (to as (old: T) => T)(own.value as T) : to;
    if (Object.is(next, own.value)) return;
    own.value = next;
    if (!mine.queued) ((mine.queued = true), queueMicrotask(mine.draw));
  };
  return [own.value as T, set] as const;
}
const useRef = <T>(first?: T) => slot(() => ({ current: first })).value as { current: T };
function useEffect(effect: () => void | (() => void), deps?: unknown[]) {
  const own = slot(() => undefined);
  if (own.deps && deps && deps.every((one, i) => Object.is(one, own.deps![i]))) return;
  own.deps = deps;
  now.effects.push(() => (own.cleanup?.(), (own.cleanup = effect())));
}

function useSyncExternalStore<T>(watch: (look: () => void) => () => void, read: () => T) {
  const [, draw] = useState({});
  useEffect(() => watch(() => draw({})), []);
  return read();
}

export const hooks = {
  useState,
  useRef,
  useEffect,
  useLayoutEffect: useEffect,
  useCallback: <T>(run: T, deps: unknown[]) => {
    const own = slot(() => run);
    if (!own.deps || !deps.every((one, i) => Object.is(one, own.deps![i]))) [own.value, own.deps] = [run, deps];
    return own.value as T;
  },
  useMemo: <T>(make: () => T) => make(),
  useDeferredValue: <T>(value: T) => value,
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
  useId: () => "id",
  useSyncExternalStore,
};

/** Calls `run` as React would, and again after each change of its state. `out` is what it gave last. `draw` calls it again, for a change from outside. `end` stops its timers and calls. */
export function mount<T>(run: () => T) {
  const view = { out: undefined as T, draw: () => {}, end: () => {} };
  const mine: Mount = {
    slots: [],
    at: 0,
    effects: [],
    queued: false,
    draw: () => {
      now = mine;
      [mine.at, mine.effects, mine.queued] = [0, [], false];
      view.out = run();
      for (const effect of mine.effects) effect();
    },
  };
  view.draw = mine.draw;
  view.end = () => mine.slots.forEach((one) => one.cleanup?.());
  mine.draw();
  return view;
}

/** Lets every answer that is ready arrive, and the page follow it. */
export const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0));
};

export type Element = { type: any; key: string | null; props: Record<string, any> };
const isElement = (node: unknown): node is Element => typeof node === "object" && node !== null && "props" in node && "type" in node;
/** Every element of a tree that `fits`, in the order in which it stands. */
export function all(node: unknown, fits: (element: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((one) => all(one, fits));
  if (!isElement(node)) return [];
  return [...(fits(node) ? [node] : []), ...Object.values(node.props).flatMap((one) => all(one, fits))];
}
/** The one element that a component of this name made. */
export function one(node: unknown, name: string, fits: (props: Record<string, any>) => boolean = () => true) {
  const found = all(node, ({ type, props }) => (typeof type === "string" ? type : type?.name) === name && fits(props));
  if (!found.length) throw new Error(`No ${name} is there.`);
  return found[0]!;
}
/** The words inside a tree, without those in its other settings. */
export function words(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(words).join("");
  return isElement(node) ? words(node.props.children) : "";
}
/** What stands in one view of a page (`Views` in src/ui.tsx), by the end of its address. */
export const viewOf = (tree: unknown, at = "") => one(tree, "Views").props.show[at]();
