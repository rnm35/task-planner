import { expect, test, type Page } from "@playwright/test";
import { moveWithKeyboard, signedInUser } from "./support";

/** The titles in one column, in order. */
function column(page: Page, name: "Todo" | "In progress" | "Done") {
  return page.getByRole("region", { name }).locator(".capitalize");
}

async function addTask(page: Page, title: string) {
  await page.getByRole("button", { name: "Add New Task" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add New Task" });
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByRole("button", { name: "Add New Task" }).click();
  await expect(dialog).toBeHidden();
}

test("create a board, add tasks, and move them by mouse and keyboard", async ({ context }) => {
  const { page } = await signedInUser(context, "Ada");

  await page.getByRole("button", { name: "Create New Board" }).click();
  await page.getByLabel("Board Name").fill("Launch");
  await page.getByRole("dialog").getByRole("button", { name: "Create New Board" }).click();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  await expect(page.getByText("Live")).toBeVisible();

  await addTask(page, "Write tests");
  await addTask(page, "Ship it");
  await expect(column(page, "Todo")).toHaveText(["Write tests", "Ship it"]);

  // Mouse: drag "Write tests" by its handle into In progress. The pointer moves in steps,
  // as a hand would; dnd-kit only starts a drag after 5 px of movement.
  const handle = page.getByRole("button", { name: "Move task: Write tests" });
  const target = page.getByRole("region", { name: "In progress" });
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 20, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 40, { steps: 15 });
  await page.mouse.up();
  await expect(column(page, "In progress")).toHaveText(["Write tests"]);
  await expect(column(page, "Todo")).toHaveText(["Ship it"]);

  // Keyboard: Space picks up, arrow keys move, Space drops; each step is announced. Done is
  // empty, so this also checks that an empty column can be reached without a mouse.
  await moveWithKeyboard(page, "Ship it", [
    { key: "ArrowRight", announced: "in In progress" },
    { key: "ArrowRight", announced: "in Done" },
  ]);
  await expect(column(page, "Done")).toHaveText(["Ship it"]);

  // Both moves were saved.
  await page.reload();
  await expect(column(page, "In progress")).toHaveText(["Write tests"]);
  await expect(column(page, "Done")).toHaveText(["Ship it"]);
});
