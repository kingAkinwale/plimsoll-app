import { expect, test, type Page } from "@playwright/test";
import { ASSET_SAC, mockIndexer } from "./fixtures";

const BREAKPOINTS = [
  { name: "mobile", width: 360, height: 800 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 900 },
] as const;

const PAGES = [
  { name: "asset list", path: "/", heading: "Is it backed? Check before you take it." },
  { name: "asset detail", path: `/asset/?sac=${ASSET_SAC}`, heading: "PUSD" },
  { name: "reporter directory", path: "/reporters/", heading: "Reporters" },
] as const;

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const dimensions = await page.evaluate(() => ({
    viewportWidth: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));

  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
  expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
}

test.describe("responsive layouts", () => {
  test.beforeEach(async ({ page }) => {
    await mockIndexer(page);
  });

  for (const breakpoint of BREAKPOINTS) {
    for (const responsivePage of PAGES) {
      test(`${responsivePage.name} fits at ${breakpoint.name} (${breakpoint.width}px)`, async ({
        page,
      }) => {
        await page.setViewportSize({
          width: breakpoint.width,
          height: breakpoint.height,
        });
        await page.goto(responsivePage.path);

        await expect(
          page.getByRole("heading", { level: 1, name: responsivePage.heading }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);

        const navToggle = page.getByRole("button", { name: /^(Menu|Close) navigation$/ });
        const nav = page.locator(".nav");

        if (breakpoint.width <= 760) {
          await expect(navToggle).toBeVisible();
          await expect(nav).toBeHidden();

          await navToggle.click();
          await expect(nav).toBeVisible();
          await navToggle.click();
          await expect(nav).toBeHidden();
        } else {
          await expect(navToggle).toBeHidden();
          await expect(nav).toBeVisible();
        }
      });
    }
  }
});
