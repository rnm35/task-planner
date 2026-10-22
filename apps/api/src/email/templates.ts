import type { EmailMessage } from "./index";

/*
 * Email content. Every message has a plain-text part (what the console transport prints, and
 * what text-only clients show) and a minimal HTML part. User-controlled values (the display
 * name) are HTML-escaped: someone could sign up with a name like "<a href=...>" to inject a
 * phishing link into an email sent from our domain.
 */

const APP_NAME = "Task Planner";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function render(options: {
  to: string;
  subject: string;
  name: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  footer: string;
}): EmailMessage {
  const { to, subject, name, paragraphs, action, footer } = options;
  const text = [
    `Hi ${name},`,
    "",
    ...paragraphs.flatMap((p) => [p, ""]),
    ...(action ? [`${action.label}: ${action.url}`, ""] : []),
    footer,
    "",
    `- ${APP_NAME}`,
  ].join("\n");
  const html = [
    `<p>Hi ${escapeHtml(name)},</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    ...(action
      ? [
          `<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>`,
          `<p style="color:#666;font-size:12px">Or paste this link into your browser: ${escapeHtml(action.url)}</p>`,
        ]
      : []),
    `<p style="color:#666;font-size:12px">${escapeHtml(footer)}</p>`,
  ].join("\n");
  return { to, subject, text, html };
}

export function verifyEmailMessage(user: { email: string; name: string }, url: string) {
  return render({
    to: user.email,
    subject: `Confirm your email for ${APP_NAME}`,
    name: user.name,
    paragraphs: ["Confirm this is your email address to finish setting up your account."],
    action: { label: "Confirm email address", url },
    footer: "This link expires in 1 hour. If you didn't create an account, ignore this email.",
  });
}

export function resetPasswordMessage(user: { email: string; name: string }, url: string) {
  return render({
    to: user.email,
    subject: `Reset your ${APP_NAME} password`,
    name: user.name,
    paragraphs: ["Someone asked to reset the password for your account."],
    action: { label: "Choose a new password", url },
    footer:
      "This link expires in 1 hour and works once. If you didn't ask for this, ignore this email; your password won't change.",
  });
}

export function passwordChangedMessage(user: { email: string; name: string }, appOrigin: string) {
  return render({
    to: user.email,
    subject: `Your ${APP_NAME} password was changed`,
    name: user.name,
    paragraphs: [
      "The password for your account was just reset, and every device was signed out.",
      "If this wasn't you, reset your password again right away.",
    ],
    action: { label: "Reset password", url: `${appOrigin}/forgot-password` },
    footer: "You're getting this because it's a security change to your account.",
  });
}

/**
 * Sent when someone tries to sign up with an address that already has an account. The sign-up
 * response itself looks identical to a new sign-up, so it doesn't reveal that the account exists;
 * the real owner finds out here instead.
 */
export function existingAccountMessage(user: { email: string; name: string }, appOrigin: string) {
  return render({
    to: user.email,
    subject: `Someone tried to sign up with your email`,
    name: user.name,
    paragraphs: [
      `Someone tried to create a ${APP_NAME} account with this email address, but you already have one.`,
      "If it was you, sign in instead, or reset your password if you've forgotten it. If it wasn't you, you can ignore this email.",
    ],
    action: { label: "Sign in", url: `${appOrigin}/sign-in` },
    footer: "No new account was created.",
  });
}
