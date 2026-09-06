import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./index";

async function run(): Promise<void> {
  await migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname });
  await pool.end();
}

run().catch(async (error) => {
  console.error("Database migration failed", error);
  await pool.end().catch(() => undefined);
  process.exit(1);
});