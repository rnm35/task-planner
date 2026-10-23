import { createHash, randomBytes } from "node:crypto";

/*
 * Invite link tokens. 32 bytes from the OS's cryptographic RNG (256 bits) is far beyond
 * guessing, so a fast hash is enough to store them: SHA-256 makes the stored value useless for
 * joining a workspace, and lookups stay a single indexed equality match. (Passwords need a slow
 * hash like Argon2 only because people choose guessable ones.)
 *
 * The token travels in the URL fragment (`/invite#token`): browsers never send the fragment to
 * a server, so it stays out of access logs, proxies and Referer headers. The web page reads it
 * and POSTs it.
 */

export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url"); // 43 characters
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function inviteUrl(appOrigin: string, token: string): string {
  return `${appOrigin}/invite#${token}`;
}
