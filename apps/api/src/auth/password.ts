import { hash, verify, type Algorithm } from "@node-rs/argon2";

/*
 * Password hashing with Argon2id, the winner of the Password Hashing Competition and OWASP's
 * first choice. It is deliberately slow and memory-hard: each guess costs an attacker 19 MiB of
 * RAM, which makes GPU/ASIC cracking of a stolen database expensive.
 *
 * Parameters are OWASP's minimum recommendation (m=19 MiB, t=2, p=1). They are stored inside the
 * hash itself (PHC string format: $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>), along with a
 * random 16-byte salt, so parameters can be raised later and old hashes still verify.
 *
 * We do not implement any of the cryptography: @node-rs/argon2 binds the reference Rust
 * implementation. Better Auth calls these two functions instead of its default (scrypt).
 */

// Argon2id is enum value 2. The library ships a `const enum`, which can't be imported as a value
// under `isolatedModules`, hence the typed literal.
const ARGON2ID = 2 as Algorithm.Argon2id;

export const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456, // KiB
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/** Constant-time comparison happens inside the library. Never throws for a wrong password. */
export async function verifyPassword(data: { hash: string; password: string }): Promise<boolean> {
  try {
    return await verify(data.hash, data.password);
  } catch {
    // Malformed stored hash: treat as a failed login rather than a 500.
    return false;
  }
}
