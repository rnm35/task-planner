import { z } from "zod";

/*
 * Password policy follows NIST SP 800-63B: a length floor, a generous ceiling so passphrases and
 * password managers work, and no composition rules (they push users towards predictable
 * patterns). The ceiling also bounds the work an attacker can force on the Argon2 hasher.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const emailSchema = z.email("Enter a valid email address").max(320);
export const displayNameSchema = z.string().trim().min(1, "Name is required").max(100);
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const signUpBodySchema = z.object({
  name: displayNameSchema,
  email: emailSchema,
  password: passwordSchema,
});
export type SignUpBody = z.infer<typeof signUpBodySchema>;

export const signInBodySchema = z.object({
  email: emailSchema,
  // No length rules on sign-in: never tell an attacker which policy an old password broke.
  password: z.string().min(1, "Password is required").max(PASSWORD_MAX_LENGTH),
});
export type SignInBody = z.infer<typeof signInBodySchema>;
