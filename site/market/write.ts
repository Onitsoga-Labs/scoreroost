import { fieldsOf } from "./fields";

/** Writes lines of code into a block again, in the shape that `Marked` of frame.tsx gives them: the values that matter stand between ** marks. */
export function write(pre: HTMLElement, code: string) {
  const make = (name: string, text = "", kind = "") => Object.assign(document.createElement(name), { textContent: text, className: kind });
  pre.replaceChildren(
    ...code.split("\n").map((line) => {
      const row = make("span", "", "line");
      for (const field of fieldsOf(line)) {
        const one = make("span", "", "one");
        one.append(...field.map(([text, matters]) => (matters ? make("b", text) : text)));
        row.append(one);
      }
      row.append("\n");
      return row;
    }),
  );
}
