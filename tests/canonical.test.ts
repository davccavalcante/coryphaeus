import { describe, expect, it } from "vitest";
import { canonicalize } from "../src/canonical.js";

describe("canonicalize", () => {
  it("sorts object keys at every depth", () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it("serializes arrays in order and preserves primitives", () => {
    expect(canonicalize([3, "x", true, null])).toBe('[3,"x",true,null]');
  });

  it("maps non-finite numbers to null", () => {
    expect(canonicalize({ a: Number.NaN, b: Number.POSITIVE_INFINITY, c: 1.5 })).toBe(
      '{"a":null,"b":null,"c":1.5}',
    );
  });

  it("omits undefined and function members and nulls undefined array slots", () => {
    expect(canonicalize({ a: undefined, b: 1, f: () => 0 })).toBe('{"b":1}');
    expect(canonicalize([undefined, 2])).toBe("[null,2]");
  });

  it("renders bigint as its decimal digits and booleans literally", () => {
    expect(canonicalize({ n: 42n, t: false })).toBe('{"n":42,"t":false}');
  });

  it("is stable regardless of key insertion order", () => {
    expect(canonicalize({ z: 1, a: 2 })).toBe(canonicalize({ a: 2, z: 1 }));
  });
});
