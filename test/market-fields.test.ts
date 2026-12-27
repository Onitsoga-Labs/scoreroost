import { expect, it } from "vitest";
import { fieldsOf } from "../site/market/fields";

it("marks what stands between ** marks, also over several fields of a line", () => {
  expect(fieldsOf('{ "a": 1, **"b": 2, "c": 3**, "d": 4 }')).toEqual([
    [['{ "a": 1, ', false], ['"b": 2, ', true]],
    [['"c": 3', true], [", ", false]],
    [['"d": 4 }', false]],
  ]);
  expect(fieldsOf('"a": **1**')).toEqual([[['"a": ', false], ["1", true], ["", false]]]);
});
