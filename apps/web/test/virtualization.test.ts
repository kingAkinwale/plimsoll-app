import { describe, expect, it } from "vitest";
import { virtualRange } from "../components/virtualization";

describe("virtualRange", () => {
  it("includes visible items and overscan while reporting spacer sizes", () => {
    expect(virtualRange(100, 50, 500, 100, 2)).toEqual({
      start: 8,
      end: 14,
      top: 400,
      bottom: 4300,
      total: 5000,
    });
  });

  it("clamps empty lists and positions beyond the end", () => {
    expect(virtualRange(0, 40, 0, 100)).toEqual({
      start: 0,
      end: 0,
      top: 0,
      bottom: 0,
      total: 0,
    });
    expect(virtualRange(3, 40, 1000, 100)).toEqual({
      start: 0,
      end: 3,
      top: 0,
      bottom: 0,
      total: 120,
    });
  });
});
