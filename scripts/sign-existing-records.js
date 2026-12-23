/**
 * One-time backfill script to sign all existing unsigned records in MongoDB.
 * Usage: node scripts/sign-existing-records.js
 * (Or with tsx if your signing helper is TypeScript: npx tsx scripts/sign-existing-records.js)
 */

const { PrismaClient } = require("@prisma/client");
const { signRecord } = require("../lib/security/signing");

const prisma = new PrismaClient();

const COLLECTIONS = [
  { name: "products", model: prisma.product },
  { name: "orders", model: prisma.order },
  { name: "invoices", model: prisma.invoice },
  { name: "stockAllocations", model: prisma.stockAllocation },
  { name: "stockTransfers", model: prisma.stockTransfer },
];

async function backfillCollection(name, model) {
  const records = await model.findMany();
  let signedCount = 0;
  let skippedCount = 0;

  for (const record of records) {
    if (record.signature) {
      skippedCount++;
      continue;
    }

    const actorId =
      record.updatedBy || record.createdBy || record.userId || "system-backfill";
    const sig = signRecord(record, actorId);

    await model.update({
      where: { id: record.id },
      data: sig,
    });
    signedCount++;
  }

  console.log(
    `[${name}] Total: ${records.length} | Signed: ${signedCount} | Skipped (already signed): ${skippedCount}`,
  );
}

async function main() {
  console.log("Starting integrity signature backfill...");
  for (const { name, model } of COLLECTIONS) {
    await backfillCollection(name, model);
  }
  console.log("Backfill complete.");
}

main()
  .catch((err) => {
    console.error("Backfill failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });