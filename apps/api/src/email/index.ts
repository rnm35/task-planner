/*
 * Outgoing email. Auth flows (verification, password reset, notices) build an EmailMessage and
 * hand it to an EmailSender. Which sender is used is configuration:
 *
 * - console: prints the message (with its link) to the API's terminal. Local development only;
 *   config validation refuses it in production.
 * - resend: Resend's HTTP API (https://resend.com), for real delivery.
 * - capture: keeps messages in memory so tests can read the links (test/helpers.ts).
 */

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export function consoleEmailSender(): EmailSender {
  return {
    async send(message) {
      const rule = "-".repeat(72);
      console.info(
        [
          rule,
          `EMAIL to ${message.to}`,
          `Subject: ${message.subject}`,
          "",
          message.text,
          rule,
        ].join("\n"),
      );
    },
  };
}

export function resendEmailSender(options: {
  apiKey: string;
  from: string;
  fetch?: typeof fetch;
}): EmailSender {
  const doFetch = options.fetch ?? fetch;
  return {
    async send(message) {
      const response = await doFetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: options.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        // Don't include the response body: it can echo the recipient address.
        throw new Error(`Resend rejected the email (HTTP ${response.status})`);
      }
    },
  };
}

/** In-memory sender for tests. */
export function captureEmailSender(): EmailSender & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
    },
  };
}

/**
 * Sends without making the caller wait. Auth endpoints must answer in the same time whether or
 * not an email goes out (e.g. password reset for an existing vs unknown address), and a slow or
 * failing provider must not break sign-up. Failures are logged instead.
 */
export function deliverInBackground(sender: EmailSender, message: EmailMessage): void {
  sender.send(message).catch((error: unknown) => {
    console.error(
      `Failed to send "${message.subject}" email:`,
      error instanceof Error ? error.message : error,
    );
  });
}

/** The sender the configuration asks for (see EMAIL_TRANSPORT in config.ts). */
export function emailSenderFromConfig(config: {
  EMAIL_TRANSPORT: "console" | "resend";
  EMAIL_FROM: string;
  RESEND_API_KEY?: string | undefined;
}): EmailSender {
  if (config.EMAIL_TRANSPORT === "resend") {
    if (!config.RESEND_API_KEY)
      throw new Error("RESEND_API_KEY is required for the resend transport");
    return resendEmailSender({ apiKey: config.RESEND_API_KEY, from: config.EMAIL_FROM });
  }
  return consoleEmailSender();
}
