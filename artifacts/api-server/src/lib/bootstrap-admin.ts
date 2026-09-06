import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { normalizeIndianPhone } from "./phone";
import { logger } from "./logger";

async function bootstrapAdmin(): Promise<void> {
  if (process.env["CONFIRM_BOOTSTRAP_ADMIN"] !== "YES") {
    throw new Error("Set CONFIRM_BOOTSTRAP_ADMIN=YES for this one-time operation");
  }
  const phone = normalizeIndianPhone(process.env["BOOTSTRAP_ADMIN_PHONE"] ?? "");
  if (!phone) {
    throw new Error("BOOTSTRAP_ADMIN_PHONE must be a valid Indian mobile number");
  }

  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.phone, phone));

  if (existing) {
    await db
      .update(usersTable)
      .set({ role: "admin" })
      .where(eq(usersTable.id, existing.id));
  } else {
    await db.insert(usersTable).values({
      phone,
      role: "admin",
      name: "Platform Admin",
      languagePref: "en",
      referralCode: `ADMIN${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
    });
  }

  logger.info({ phoneSuffix: phone.slice(-4) }, "Administrator account bootstrapped");
}

bootstrapAdmin()
  .then(() => process.exit(0))
  .catch((error) => {
    logger.error({ err: error }, "Administrator bootstrap failed");
    process.exit(1);
  });