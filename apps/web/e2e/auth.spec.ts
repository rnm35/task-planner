import { expect, test } from "@playwright/test";
import {
  confirmEmail,
  PASSWORD,
  signedInUser,
  signUpInBrowser,
  totpCode,
  uniqueEmail,
} from "./support";

test("sign up, confirm the email, and land in your own workspace", async ({ page }) => {
  const email = uniqueEmail("ada");
  await signUpInBrowser(page, "Ada", email);
  // Not signed in yet: the boards need the email confirmed first.
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);

  await confirmEmail(page, email);
  await expect(page.getByText("Ada's workspace").first()).toBeVisible();
});

test("set up two-step verification, then sign in with a code", async ({ context }) => {
  const { page, email } = await signedInUser(context, "Grace");

  await page.goto("/settings/security");
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  await page.getByLabel("Confirm your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  // The key a person would type into their authenticator app if they can't scan the QR code.
  const manualKey = await page
    .locator("p", { hasText: "Enter this key instead" })
    .locator("code")
    .innerText();
  await page.getByLabel("Authentication code").fill(totpCode(manualKey));
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByText("Two-step verification is on.")).toBeVisible();

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  // The password alone isn't enough any more.
  await expect(page.getByRole("heading", { name: "Two-step verification" })).toBeVisible();
  await page.getByLabel("Authentication code").fill(totpCode(manualKey));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByText("Grace's workspace").first()).toBeVisible();
});

test("the demo needs no sign-up", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Try the demo, no sign-up" }).click();
  await expect(page.getByText("You're trying the demo.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Web Development Board" })).toBeVisible();
});
