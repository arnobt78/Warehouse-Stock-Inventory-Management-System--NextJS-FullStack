import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 8;

// Matches standard bcrypt hash prefixes: $2a$, $2b$, or $2y$
// followed by 2-digit cost factor, $, and 53 base64-like characters.
const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export interface PasswordPolicyResult {
  valid: boolean;
  error?: string;
}

/**
 * Checks whether a plaintext password meets the minimum security policy.
 * Call this BEFORE hashing whenever a user signs up, resets a password,
 * or changes their password.
 */
export function validatePasswordPolicy(plain: string): PasswordPolicyResult {
  if (typeof plain !== "string" || plain.length === 0) {
    return { valid: false, error: "Password is required." };
  }

  if (plain.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }

  return { valid: true };
}

/**
 * Checks whether a stored string is already a valid bcrypt hash
 * starting with $2a$, $2b$, or $2y$.
 */
export function isBcryptHash(value: string): boolean {
  if (typeof value !== "string") {
    return false;
  }
  return BCRYPT_HASH_REGEX.test(value);
}

/**
 * Hashes a plaintext password using bcrypt with 12 salt rounds.
 * Always validates the password policy first.
 */
export async function hashPassword(plain: string): Promise<string> {
  const policy = validatePasswordPolicy(plain);
  if (!policy.valid) {
    throw new Error(policy.error);
  }

  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  return bcrypt.hash(plain, salt);
}

/**
 * Verifies a plaintext password against a stored bcrypt hash.
 * Uses constant-time comparison internally to prevent timing attacks.
 */
export async function verifyPassword(
  plain: string,
  hash: string
): Promise<boolean> {
  if (typeof plain !== "string" || typeof hash !== "string") {
    return false;
  }

  if (!isBcryptHash(hash)) {
    return false;
  }

  return bcrypt.compare(plain, hash);
}