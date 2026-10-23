import { readFile } from "node:fs/promises";
import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { Secret, TOTP } from "otpauth";
import { ORIGIN, OUTBOX } from "../playwright.config";

/* Shared helpers for the end-to-end tests. */

export const PASSWORD = "correct horse battery staple";

let counter = 0;
/** A unique address per call, so tests running in parallel never collide. */
export function uniqueEmail(label: string): string {
  counter += 1;
  return `${label}-${Date.now()}-${process.pid}-${counter}@example.test`;
}

interface Email {
  to: string;
  subject: string;
  text: string;
}

/** The newest email to `to` whose subject contains `subject`, waiting for it to arrive. */
export async function emailTo(to: string, subject: string): Promise<Email> {
  let found: Email | undefined;
  await expect
    .poll(
      async () => {
        const lines = (await readFile(OUTBOX, "utf8").catch(() => "")).split("\n").filter(Boolean);
        found = lines
          .map((line) => JSON.parse(line) as Email)
          .findLast((m) => m.to === to.toLowerCase() && m.subject.includes(subject));
        return Boolean(found);
      },
      { message: `email "${subject}" to ${to}`, timeout: 10_000 },
    )
    .toBe(true);
  return found!;
}

export function linkIn(email: Email): string {
  const match = /https?:\/\/\S+/.exec(email.text);
  if (!match) throw new Error(`no link in "${email.subject}"`);
  return match[0];
}

/** Signs up through the page, as a person would, ending on "Check your email". */
export async function signUpInBrowser(page: Page, name: string, email: string): Promise<void> {
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
}

/** Opens the confirmation link (which also signs the browser in) and goes to the boards. */
export async function confirmEmail(page: Page, email: string): Promise<void> {
  await page.goto(linkIn(await emailTo(email, "Confirm")));
  await expect(page.getByRole("heading", { name: "Email confirmed" })).toBeVisible();
  await page.getByRole("link", { name: "Go to your boards" }).click();
}

/**
 * A signed-in user for tests that aren't about signing up: the account is created through the
 * API (same endpoints the page uses), then the emailed link signs this browser context in.
 */
export async function signedInUser(context: BrowserContext, name: string) {
  const email = uniqueEmail(name.toLowerCase());
  const response = await context.request.post("/api/auth/sign-up/email", {
    headers: { origin: ORIGIN },
    data: { name, email, password: PASSWORD, callbackURL: "/email-verified" },
  });
  expect(response.ok()).toBe(true);
  const page = await context.newPage();
  await confirmEmail(page, email);
  await expect(page.getByText(`${name}'s workspace`).first()).toBeVisible();
  return { page, email, name };
}

/** API calls made as the signed-in browser user (cookies shared with the context). */
export function apiAs(request: APIRequestContext) {
  // The CSRF check wants our Origin on every write, as a browser would send it.
  const headers = { origin: ORIGIN };
  return {
    get: (path: string) => request.get(`/api/v1${path}`),
    post: (path: string, data: unknown) => request.post(`/api/v1${path}`, { headers, data }),
  };
}

/** The current code for an authenticator set up with this manual key. */
export function totpCode(manualKey: string): string {
  const totp = new TOTP({
    secret: Secret.fromBase32(manualKey.replace(/\s+/g, "")),
    digits: 6,
    period: 30,
  });
  return totp.generate();
}

/**
 * Moves a task with the keyboard the way a screen-reader user would: one key at a time, waiting
 * for each step to be announced before the next (dnd-kit re-measures between steps). Returns
 * when the drop has been announced.
 */
export async function moveWithKeyboard(
  page: Page,
  title: string,
  steps: Array<{ key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"; announced: string }>,
): Promise<void> {
  const announcer = page.locator('[id^="DndLiveRegion"]');
  await page.getByRole("button", { name: `Move task: ${title}` }).focus();
  await page.keyboard.press("Space");
  await expect(announcer).toContainText(`Picked up ${title}.`);
  for (const step of steps) {
    await page.keyboard.press(step.key);
    await expect(announcer).toContainText(`${title} is now ${step.announced}`);
  }
  await page.keyboard.press("Space");
  await expect(announcer).toContainText(`Dropped ${title}.`);
}
