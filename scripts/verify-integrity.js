/**
 * CLI integrity verification script.
 * Usage: node scripts/verify-integrity.js
 * (Or with tsx if your signing helper is TypeScript: npx tsx scripts/verify-integrity.js)
 */

const { PrismaClient } = require("@prisma/client");
const { verifyRecord } = require("../lib/security/signing");

const prisma = new PrismaClient();

const COLLECTIONS = [
  { name: "products", model: prisma.product },
  { name: "orders", model: prisma.order },
  { name: "invoices", model: prisma.invoice },
  { name: "stockAllocations", model: prisma.stockAllocation },
  { name: "stockTransfers", model: prisma.stockTransfer },
];

async function verifyCollection(name, model) {
  const records = await model.findMany();
  const tampered = [];
  const unsigned = [];

  for (const record of records) {
    if (!record.signature) {
      unsigned.push(record.id);
      continue;
    }

    const result = verifyRecord(record);
    // Works whether verifyRecord returns a boolean or { valid: boolean }
    const isValid = typeof result === "boolean" ? result : Boolean(result?.valid);
    if (!isValid) {
      tampered.push(record.id);
    }
  }

  console.log(
    `[${name}] Total: ${records.length} | Valid: ${records.length - tampered.length - unsigned.length} | Unsigned: ${unsigned.length} | Tampered: ${tampered.length}`,
  );
  if (tampered.length > 0) {
    console.error(`  Tampered ${name} IDs:`, tampered);
  }
  if (unsigned.length > 0) {
    console.warn(`  Unsigned ${name} IDs:`, unsigned);
  }

  return { tampered: tampered.length, unsigned: unsigned.length };
}

async function main() {
  console.log("Verifying record integrity...");
  let totalTampered = 0;
  let totalUnsigned = 0;

  for (const { name, model } of COLLECTIONS) {
    const { tampered, unsigned } = await verifyCollection(name, model);
    totalTampered += tampered;
    totalUnsigned += unsigned;
  }

  if (totalTampered > 0) {
    console.error(`FAIL: ${totalTampered} tampered record(s) found.`);
    process.exit(1);
  }

  console.log(
    `PASS: 0 tampered records found${totalUnsigned > 0 ? ` (${totalUnsigned} unsigned)` : ""}.`,
  );
}

main()
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });