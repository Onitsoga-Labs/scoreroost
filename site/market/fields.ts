/** One line of code as fields that stay together, each in parts. What stands between ** marks matters, also when the marks are in two fields. */
export function fieldsOf(line: string): [text: string, matters: boolean][][] {
  let on = false;
  return line.split(/(?<=, )(?=")/).map((field) => field.split("**").map((text, i) => [text, i ? (on = !on) : on]));
}
