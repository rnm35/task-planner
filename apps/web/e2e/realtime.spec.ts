import { expect, test, type Page } from "@playwright/test";
import { apiAs, moveWithKeyboard, signedInUser } from "./support";

/*
 * Two people in two separate browsers (separate cookie jars) on the same board: changes made by
 * one appear for the other without a reload, over the board's WebSocket.
 */
function column(page: Page, name: "Todo" | "In progress" | "Done") {
  return page.getByRole("region", { name }).locator(".capitalize");
}

test("two people on one board see each other and each other's changes live", async ({
  browser,
}) => {
  const adaContext = await browser.newContext();
  const linusContext = await browser.newContext();
  try {
    const ada = await signedInUser(adaContext, "Ada");
    const linus = await signedInUser(linusContext, "Linus");

    // Ada makes a board in her workspace and invites Linus as an editor.
    const adaApi = apiAs(adaContext.request);
    const me = (await (await adaApi.get("/me")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = me.workspaces[0]!.id;
    const board = (await (
      await adaApi.post(`/workspaces/${workspaceId}/boards`, { name: "Shared" })
    ).json()) as { id: string };
    const invite = (await (
      await adaApi.post(`/workspaces/${workspaceId}/invites`, { role: "editor" })
    ).json()) as { url: string };
    const token = invite.url.split("#")[1];
    const accepted = await apiAs(linusContext.request).post("/invites/accept", { token });
    expect(accepted.ok()).toBe(true);

    await ada.page.goto(`/boards/${board.id}`);
    await linus.page.goto(`/boards/${board.id}`);
    await expect(ada.page.getByText("Live")).toBeVisible();
    await expect(linus.page.getByText("Live")).toBeVisible();

    // Presence: each sees the other.
    await expect(ada.page.getByText("Also viewing this board: Linus")).toBeAttached();
    await expect(linus.page.getByText("Also viewing this board: Ada")).toBeAttached();

    // Ada adds a task; it appears for Linus without a reload.
    await ada.page.getByRole("button", { name: "Add New Task" }).first().click();
    const dialog = ada.page.getByRole("dialog", { name: "Add New Task" });
    await dialog.getByLabel("Title").fill("Plan the launch");
    await dialog.getByRole("button", { name: "Add New Task" }).click();
    await expect(column(linus.page, "Todo")).toHaveText(["Plan the launch"]);

    // Linus moves it with the keyboard; Ada sees it move.
    await moveWithKeyboard(linus.page, "Plan the launch", [
      { key: "ArrowRight", announced: "in In progress" },
    ]);
    await expect(column(ada.page, "In progress")).toHaveText(["Plan the launch"]);
    await expect(column(ada.page, "Todo")).toHaveText([]);

    // When Linus leaves, Ada's presence list empties.
    await linus.page.close();
    await expect(ada.page.getByText("Also viewing this board: Linus")).not.toBeAttached();
  } finally {
    await adaContext.close();
    await linusContext.close();
  }
});
