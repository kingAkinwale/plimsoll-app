import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BACK_TO_TOP_THRESHOLD, BackToTop, shouldShowBackToTop } from "../components/BackToTop";

describe("shouldShowBackToTop", () => {
  it("stays hidden at the top of the page", () => {
    expect(shouldShowBackToTop(0)).toBe(false);
    expect(shouldShowBackToTop(BACK_TO_TOP_THRESHOLD)).toBe(false);
  });

  it("shows after the reader scrolls past the threshold", () => {
    expect(shouldShowBackToTop(BACK_TO_TOP_THRESHOLD + 1)).toBe(true);
    expect(shouldShowBackToTop(5_000)).toBe(true);
  });

  it("accepts a custom threshold", () => {
    expect(shouldShowBackToTop(150, 100)).toBe(true);
    expect(shouldShowBackToTop(90, 100)).toBe(false);
  });
});

describe("BackToTop", () => {
  it("renders nothing before the reader scrolls", () => {
    expect(renderToStaticMarkup(createElement(BackToTop))).toBe("");
  });
});
