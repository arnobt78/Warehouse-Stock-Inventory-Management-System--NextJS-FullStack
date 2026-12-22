const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

const prisma = new PrismaClient();
const SALT_ROUNDS = 12;

async function main() {
  const users = await prisma.user.findMany({
    select: { id: true, email: true, password: true },
  });

  let updated = 0;
  let skipped = 0;

  for (const user of users) {
    if (typeof user.password === "string" && user.password.startsWith("$2")) {
      skipped++;
      continue;
    }

    if (!user.password) {
      console.warn(`Skipping ${user.email}: empty password field`);
      skipped++;
      continue;
    }

    const salt = await bcrypt.genSalt(SALT_ROUNDS);
    const hashedPassword = await bcrypt.hash(user.password, salt);

    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });

    console.log(`Rehashed password for: ${user.email}`);
    updated++;
  }

  console.log(`\nDone. Updated: ${updated}, Skipped (already hashed): ${skipped}`);
}

main()
  .catch((err) => {
    console.error("Rehash script failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });