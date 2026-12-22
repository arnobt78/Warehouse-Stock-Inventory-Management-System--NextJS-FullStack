import crypto from "crypto";
import { getActiveKeyId, getPrivateKey, getPublicKey } from "./keys";

export interface SignatureMetadata {
  integrityHash: string;
  signature: string;
  signingKeyId: string;
  signedBy: string;
  signedAt: Date;
}

export interface SignedRecord extends Record<string, unknown> {
  integrityHash?: string | null;
  signature?: string | null;
  signingKeyId?: string | null;
  signedBy?: string | null;
  signedAt?: Date | string | null;
}

export interface VerificationResult {
  valid: boolean;
  reason: string;
}

// Exact important business fields across Product, Order, OrderItem,
// Invoice, StockAllocation, and StockTransfer from your schema.prisma.
const SIGNED_FIELDS = [
  "id",
  // Product
  "name",
  "sku",
  "price",
  "quantity",
  "reservedQuantity",
  "categoryId",
  "supplierId",
  "expirationDate",
  "deletedAt",
  // Order & Invoice
  "orderNumber",
  "invoiceNumber",
  "orderId",
  "userId",
  "clientId",
  "status",
  "paymentStatus",
  "subtotal",
  "tax",
  "shipping",
  "discount",
  "total",
  "amountPaid",
  "amountDue",
  "dueDate",
  // OrderItem
  "productId",
  "productName",
  "warehouseId",
  "warehouseName",
  // StockTransfer
  "fromWarehouseId",
  "toWarehouseId",
  "completedAt",
] as const;

function normalizeValue(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") return Number(value.toFixed(4));
  return value;
}

/**
 * Picks only the important business fields present on the record,
 * normalizes numbers/BigInts/dates, and returns a deterministic JSON
 * string with keys sorted alphabetically.
 */
export function canonicalize(record: Record<string, unknown>): string {
  const picked: Record<string, unknown> = {};

  for (const field of SIGNED_FIELDS) {
    if (field in record && record[field] !== undefined) {
      picked[field] = normalizeValue(record[field]);
    }
  }

  const sortedObj: Record<string, unknown> = {};
  for (const key of Object.keys(picked).sort()) {
    sortedObj[key] = picked[key];
  }

  return JSON.stringify(sortedObj);
}

function computeSha256(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function buildSigningPayload(
  integrityHash: string,
  signedBy: string,
  signedAt: Date
): Buffer {
  // Sorted keys guarantee identical bytes during sign and verify
  return Buffer.from(
    JSON.stringify({
      integrityHash,
      signedAt: signedAt.toISOString(),
      signedBy,
    }),
    "utf8"
  );
}

/**
 * Computes the SHA-256 integrityHash of the record and signs
 * (integrityHash + signedBy + signedAt) using the active Ed25519 private key.
 */
export function signRecord(
  record: Record<string, unknown>,
  userId: string
): SignatureMetadata {
  const canonicalData = canonicalize(record);
  const integrityHash = computeSha256(canonicalData);
  const signingKeyId = getActiveKeyId();
  const signedBy = userId;
  const signedAt = new Date();

  const payload = buildSigningPayload(integrityHash, signedBy, signedAt);
  const privateKey = getPrivateKey();
  const signature = crypto.sign(null, payload, privateKey).toString("base64");

  return {
    integrityHash,
    signature,
    signingKeyId,
    signedBy,
    signedAt,
  };
}

/**
 * Recomputes the SHA-256 hash and verifies the Ed25519 signature using
 * getPublicKey(record.signingKeyId). Returns a clear "unsigned" reason
 * for legacy or unsigned records.
 */
export function verifyRecord(record: SignedRecord): VerificationResult {
  if (
    !record.integrityHash ||
    !record.signature ||
    !record.signingKeyId ||
    !record.signedBy ||
    !record.signedAt
  ) {
    return { valid: false, reason: "unsigned" };
  }

  const canonicalData = canonicalize(record);
  const expectedHash = computeSha256(canonicalData);

  if (expectedHash !== record.integrityHash) {
    return {
      valid: false,
      reason: "integrity hash mismatch (record data was modified)",
    };
  }

  let publicKey: crypto.KeyObject | string;
  try {
    publicKey = getPublicKey(record.signingKeyId);
  } catch {
    return {
      valid: false,
      reason: `unknown signing key: ${record.signingKeyId}`,
    };
  }

  const signedAtDate =
    record.signedAt instanceof Date
      ? record.signedAt
      : new Date(record.signedAt);

  if (Number.isNaN(signedAtDate.getTime())) {
    return { valid: false, reason: "invalid signedAt timestamp" };
  }

  const payload = buildSigningPayload(
    record.integrityHash,
    record.signedBy,
    signedAtDate
  );

  const signatureBuffer = Buffer.from(record.signature, "base64");
  const isSignatureValid = crypto.verify(
    null,
    payload,
    publicKey,
    signatureBuffer
  );

  return isSignatureValid
    ? { valid: true, reason: "verified" }
    : { valid: false, reason: "invalid signature" };
}