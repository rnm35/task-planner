import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureEmailSender,
  deliverInBackground,
  resendEmailSender,
  type EmailSender,
} from "./index";
import { escapeHtml, resetPasswordMessage, verifyEmailMessage } from "./templates";

const user = { email: "ada@example.test", name: "Ada" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("templates", () => {
  it("escape HTML special characters", () => {
    expect(escapeHtml(`<b class="x">Tom & 'Jerry'</b>`)).toBe(
      "&lt;b class=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/b&gt;",
    );
  });

  it("put the link in both parts, escaped in HTML", () => {
    const url = "https://app.example/api/auth/verify-email?token=abc&callbackURL=%2F";
    const message = verifyEmailMessage(user, url);
    expect(message.to).toBe(user.email);
    expect(message.text).toContain(url);
    expect(message.html).toContain(`href="${url.replace("&", "&amp;")}"`);
  });

  it("never put a raw user-supplied name into HTML", () => {
    const message = resetPasswordMessage(
      { ...user, name: "<img src=x onerror=alert(1)>" },
      "https://x",
    );
    expect(message.html).not.toContain("<img");
    expect(message.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("resendEmailSender", () => {
  it("posts the message to Resend's API with the key as a bearer token", async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({ id: "1" }), { status: 200 }),
    );
    const sender = resendEmailSender({
      apiKey: "re_test",
      from: "App <a@b.test>",
      fetch: fetchMock,
    });
    await sender.send({ to: "ada@example.test", subject: "Hi", text: "t", html: "<p>h</p>" });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ authorization: "Bearer re_test" });
    expect(JSON.parse(init?.body as string)).toEqual({
      from: "App <a@b.test>",
      to: ["ada@example.test"],
      subject: "Hi",
      text: "t",
      html: "<p>h</p>",
    });
  });

  it("fails on a non-2xx response without echoing the response body", async () => {
    const fetchMock = vi.fn(
      async () => new Response("ada@example.test is invalid", { status: 422 }),
    );
    const sender = resendEmailSender({ apiKey: "k", from: "a@b.test", fetch: fetchMock });
    const error = await sender
      .send({ to: "ada@example.test", subject: "s", text: "t", html: "h" })
      .catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Resend rejected the email (HTTP 422)");
  });
});

describe("deliverInBackground", () => {
  it("hands the message over synchronously and doesn't throw if sending fails", async () => {
    const outbox = captureEmailSender();
    deliverInBackground(outbox, { to: "a@b.test", subject: "s", text: "t", html: "h" });
    expect(outbox.sent).toHaveLength(1);

    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: EmailSender = { send: () => Promise.reject(new Error("provider down")) };
    expect(() =>
      deliverInBackground(failing, { to: "a@b.test", subject: "Reset", text: "t", html: "h" }),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors).toHaveBeenCalledWith('Failed to send "Reset" email:', "provider down");
  });
});
