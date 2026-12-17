#!/usr/bin/env node
"use strict";

/**
 * Generates an Ed25519 key pair for signing database records.
 *
 * Usage:
 *   node scripts/generate-keys.js            -> creates key-v1
 *   node scripts/generate-keys.js key-v2     -> creates key-v2 (rotation)
 *
 * Output (project root):
 *   keys/<keyId>-private.pem   (SECRET: never commit, never share)
 *   keys/<keyId>-public.pem    (used to verify signatures)
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const KEY_ID_PATTERN = /^key-v\d+$/;

// 1) Read and validate the key ID from the command line.
const keyId = process.argv[2] ?? "key-v1";

if (!KEY_ID_PATTERN.test(keyId)) {
  console.error(
    `Invalid key ID "${keyId}". Use the format key-v<number>, e.g. key-v1 or key-v2.`,
  );
  process.exit(1);
}

// 2) Work out where the files go (<project root>/keys/).
const keysDir = path.resolve(__dirname, "..", "keys");
const privatePath = path.join(keysDir, `${keyId}-private.pem`);
const publicPath = path.join(keysDir, `${keyId}-public.pem`);

fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });

// 3) Refuse to overwrite: overwriting a key would make every old signature unverifiable.
for (const file of [privatePath, publicPath]) {
  if (fs.existsSync(file)) {
    console.error(`Refusing to overwrite existing file: ${file}`);
    console.error(`Use a new key ID instead (e.g. key-v2).`);
    process.exit(1);
  }
}

// 4) Generate the key pair.
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

// 5) Write the files. flag "wx" means "fail if the file already exists".
let privateWritten = false;
try {
  fs.writeFileSync(privatePath, privateKey, { mode: 0o600, flag: "wx" });
  privateWritten = true;
  fs.writeFileSync(publicPath, publicKey, { mode: 0o644, flag: "wx" });
} catch (err) {
  // Don't leave a half-created pair behind.
  if (privateWritten) fs.rmSync(privatePath, { force: true });
  console.error("Failed to write key files:", err.message);
  process.exit(1);
}

console.log(`Created key pair "${keyId}":`);
console.log(`  private: keys/${keyId}-private.pem  (keep secret)`);
console.log(`  public : keys/${keyId}-public.pem`);
console.log("");
console.log("To use it, set these in your .env and restart the dev server:");
console.log(`  SIGNING_KEY_ID="${keyId}"`);
console.log(`  SIGNING_PRIVATE_KEY_PATH="./keys/${keyId}-private.pem"`);
console.log(`  SIGNING_PUBLIC_KEY_PATH="./keys/${keyId}-public.pem"`);