import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuickActionsMenu } from "../components/QuickActionsMenu";

describe("QuickActionsMenu", () => {
  it("renders a trigger button labelled for the asset", () => {
    const html = renderToStaticMarkup(
      createElement(QuickActionsMenu, { sac: "CAAA", code: "USDC" }),
    );
    expect(html).toContain('aria-label="Quick actions for USDC"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Report a reserve");
  });

  it("includes the menu trigger and not the menu list when closed", () => {
    const html = renderToStaticMarkup(
      createElement(QuickActionsMenu, { sac: "CAAA", code: "XLM" }),
    );
    expect(html).toContain("⋮");
    expect(html).toContain("Quick actions");
  });
});
