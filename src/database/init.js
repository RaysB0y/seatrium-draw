import { pool } from "../config/database.js";
import { migrateDatabase } from "./migrate.js";
import { seedEmployeesIfEmpty } from "./seed.js";

export async function initializeDatabase() {
  await migrateDatabase();
  const seededCount = await seedEmployeesIfEmpty();
  if (seededCount > 0) {
    console.log(`Imported ${seededCount} employees from the private seed file.`);
  }
  console.log("Database tables initialized.");
}

if (process.argv[1]?.endsWith("init.js")) {
  initializeDatabase()
    .then(() => pool.end())
    .catch((error) => {
      console.error("Database initialization failed:", error.message);
      pool.end().finally(() => process.exit(1));
    });
}
