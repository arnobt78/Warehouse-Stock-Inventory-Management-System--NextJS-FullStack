/**
 * Key management for Ed25519 record signatures (server-side only).
 *
 * - getActiveKeyId():   which key signs NEW records (from SIGNING_KEY_ID)
 * - getPrivateKey():    the active private key (used to sign)
 * - getPublicKey(id):   the public key for ANY key ID (used to verify old and new records)
 *
 * Old public keys live next to the active one as keys/<keyId>-public.pem,
 * so after rotating to key-v2, records signed with key-v1 still verify.
 *
 * SECURITY: a keyId stored in the database is untrusted input (someone could edit it).
 * It is validated against a strict pattern before it is ever used to build a file path.
 *
 * Never import this file from client components (it reads files with `fs`).
 */

import fs from "node:fs";
import path from "node:path";
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";

const KEY_ID_PATTERN = /^key-v\d+$/;
const MAX_KEY_ID_LENGTH = 20;

/** Thrown for any key problem. Messages are safe to log (never contain key material). */
export class KeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeyError";
  }
}

// ---------------------------------------------------------------------------
// Caches: read each key file from disk once, then reuse the parsed key.
// Only successful loads are cached.
// ---------------------------------------------------------------------------
const publicKeyCache = new Map<string, KeyObject>();
let privateKeyCache: { keyId: string; key: KeyObject } | null = null;

/** Clears cached keys. Used by tests, or after changing env/key files at runtime. */
export function clearKeyCache(): void {
  publicKeyCache.clear();
  privateKeyCache = null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** True only for strings like "key-v1" or "key-v12". Safe to call with anything. */
export function isValidKeyId(keyId: unknown): keyId is string {
  return (
    typeof keyId === "string" &&
    keyId.length <= MAX_KEY_ID_LENGTH &&
    KEY_ID_PATTERN.test(keyId)
  );
}

/** True if the key ID is listed in SIGNING_REVOKED_KEY_IDS (compromised keys). */
export function isKeyRevoked(keyId: string): boolean {
  const revoked = (process.env.SIGNING_REVOKED_KEY_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return revoked.includes(keyId);
}

function resolveEnvPath(
  name: "SIGNING_PRIVATE_KEY_PATH" | "SIGNING_PUBLIC_KEY_PATH",
): string {
  const value = process.env[name]?.trim();
  if (!value) throw new KeyError(`${name} is not set`);
  return path.resolve(process.cwd(), value);
}

function readPemFile(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    // Only the file name is reported, not the full path.
    throw new KeyError(`Could not read key file "${path.basename(file)}"`);
  }
}

/** Where the public key file for a given (already validated) key ID lives. */
function publicKeyPathFor(keyId: string): string {
  const activePublicPath = resolveEnvPath("SIGNING_PUBLIC_KEY_PATH");

  // The active key uses the exact path from .env.
  if (keyId === getActiveKeyId()) return activePublicPath;

  // Older keys live in the same folder, named <keyId>-public.pem.
  const keysDir = path.dirname(activePublicPath);
  const file = path.join(keysDir, `${keyId}-public.pem`);

  // Defense in depth: the result must sit directly inside the keys folder.
  if (path.dirname(file) !== keysDir) {
    throw new KeyError("Invalid key path");
  }
  return file;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** The key ID used to sign new records, e.g. "key-v2". */
export function getActiveKeyId(): string {
  const keyId = process.env.SIGNING_KEY_ID?.trim();
  if (!keyId) throw new KeyError("SIGNING_KEY_ID is not set");
  if (!isValidKeyId(keyId)) {
    throw new KeyError("SIGNING_KEY_ID has an invalid format (expected key-v<number>)");
  }
  return keyId;
}

/** The private key of the active key ID. Use it only for signing. */
export function getPrivateKey(): KeyObject {
  const keyId = getActiveKeyId();

  if (isKeyRevoked(keyId)) {
    throw new KeyError(`Active key ${keyId} is revoked; rotate to a new key`);
  }
  if (privateKeyCache && privateKeyCache.keyId === keyId) {
    return privateKeyCache.key;
  }

  const pem = readPemFile(resolveEnvPath("SIGNING_PRIVATE_KEY_PATH"));

  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new KeyError("Private key file is not a valid PEM key");
  }
  if (key.asymmetricKeyType !== "ed25519") {
    throw new KeyError("Private key must be an Ed25519 key");
  }

  // Safety check: the private key must match the public key filed under the same ID.
  // This catches mistakes like SIGNING_KEY_ID=key-v2 while the paths still point at v1.
  const derivedPublic = createPublicKey(key).export({ type: "spki", format: "der" });
  const filedPublic = getPublicKey(keyId).export({ type: "spki", format: "der" });
  if (!derivedPublic.equals(filedPublic)) {
    throw new KeyError(
      `Private key does not match the public key for ${keyId}; check your .env paths`,
    );
  }

  privateKeyCache = { keyId, key };
  return key;
}

/**
 * Public key for ANY key ID (active or old). `keyId` may come from the database,
 * so it is treated as untrusted and validated first.
 */
export function getPublicKey(keyId: string): KeyObject {
  if (!isValidKeyId(keyId)) {
    // Do not echo the bad value back: it may be attacker-controlled.
    throw new KeyError("Invalid key ID format");
  }

  const cached = publicKeyCache.get(keyId);
  if (cached) return cached;

  const pem = readPemFile(publicKeyPathFor(keyId));

  // createPublicKey() would silently accept a PRIVATE key PEM, so refuse that explicitly.
  if (pem.includes("PRIVATE KEY")) {
    throw new KeyError(`The public key file for ${keyId} contains a private key`);
  }

  let key: KeyObject;
  try {
    key = createPublicKey(pem);
  } catch {
    throw new KeyError(`Public key file for ${keyId} is not a valid PEM key`);
  }
  if (key.asymmetricKeyType !== "ed25519") {
    throw new KeyError(`Public key for ${keyId} must be an Ed25519 key`);
  }

  publicKeyCache.set(keyId, key);
  return key;
}