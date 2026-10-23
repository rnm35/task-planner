import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signedInUser } from "./support";

/*
 * Automated accessibility checks (axe-core) on the main pages and dialogs, against WCAG 2.1 A
 * and AA. A failure lists each rule with the elements that break it. Automated checks catch
 * roughly the mechanical problems (labels, contrast, roles); keyboard use and screen-reader
 * announcements are covered by the board tests, and nothing here replaces a manual audit.
 */
async function expectNoViolations(page: Page, where: string) {
  // Dialogs fade in; measured half-way, colours are partly transparent and contrast is wrong.
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== "running"),
  );
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes
        .map((n) => `${n.target.join(" ")}: ${n.failureSummary ?? ""}`)
        .join("\n  ")}`,
  );
  expect(summary, `${where}:\n${summary.join("\n")}`).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} theme`, () => {
    // The app keeps its own theme setting (and defaults to dark whatever the system says), so
    // choose it the way the theme toggle does: through its saved preference.
    test.beforeEach(async ({ context }) => {
      await context.addInitScript((value) => {
        localStorage.setItem("vite-ui-theme", value);
      }, theme);
    });

    test("signed-out pages", async ({ page }) => {
      for (const path of ["/sign-in", "/sign-up", "/forgot-password"]) {
        await page.goto(path);
        await expect(page.getByRole("heading").first()).toBeVisible();
        await expectNoViolations(page, path);
      }

      // Error states: red text must be readable too.
      await page.goto("/sign-up");
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page.getByText("Name is required")).toBeVisible();
      await expectNoViolations(page, "/sign-up with validation errors");
      await page.goto("/sign-in");
      await page.getByLabel("Email").fill("nobody@example.test");
      await page.getByLabel("Password").fill("not the right password");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expectNoViolations(page, "/sign-in after a wrong password");
    });

    test("signed-in pages and dialogs", async ({ context }) => {
      const { page } = await signedInUser(context, "Ada");
      await expectNoViolations(page, "home (calendar)");

      await page.getByRole("button", { name: "Create New Board" }).click();
      await expectNoViolations(page, "new board dialog");
      await page.getByLabel("Board Name").fill("Launch");
      await page.getByRole("dialog").getByRole("button", { name: "Create New Board" }).click();
      await expect(page.getByText("Live")).toBeVisible();

      await page.getByRole("button", { name: "Add New Task" }).first().click();
      await expectNoViolations(page, "add task dialog");
      const dialog = page.getByRole("dialog", { name: "Add New Task" });
      await dialog.getByLabel("Title").fill("Write tests");
      await dialog.getByRole("button", { name: "Add New Task" }).click();
      await expect(dialog).toBeHidden();
      await expectNoViolations(page, "board");

      await page.getByRole("region", { name: "Todo" }).getByText("Write tests").click();
      await expect(page.getByRole("dialog", { name: "Write tests" })).toBeVisible();
      await expectNoViolations(page, "task dialog with comments");
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Activity" }).click();
      await expectNoViolations(page, "activity panel");
      await page.keyboard.press("Escape");

      for (const path of ["/settings/security", "/settings/workspace", "/settings/tokens"]) {
        await page.goto(path);
        await expect(page.getByRole("heading").first()).toBeVisible();
        await expectNoViolations(page, path);
      }
    });
  });
}
