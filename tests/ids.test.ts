import { describe, expect, it } from "vitest";
import { parseId } from "../src/http/ids.js";

describe("parseId", () => {
  it.each([
    ["1", 1],
    ["42", 42],
    ["007", 7],
    ["0", 0],
    [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
  ])("parses %s", (raw, expected) => {
    expect(parseId(raw)).toBe(expected);
  });

  it.each(["", " ", "abc", "-1", "+1", "1.5", "1e3", "0x1", "1 ", " 1", "9007199254740993", "99999999999999999999"])(
    "rejects %j",
    (raw) => {
      expect(parseId(raw)).toBeUndefined();
    },
  );
});
