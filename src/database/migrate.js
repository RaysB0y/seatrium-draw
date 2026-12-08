import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, waitForDatabase } from "../config/database.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDirectory = path.resolve(__dirname, "../../migrations");

export async function migrateDatabase() {
  await waitForDatabase();
  const migrationClient = await pool.connect();
  let migrationLockAcquired = false;

  try {
    await migrationClient.query("SELECT pg_advisory_lock(741852963)");
    migrationLockAcquired = true;
    await migrationClient.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const files = (await fs.readdir(migrationsDirectory))
      .filter((file) => /^\d+_.+\.sql$/.test(file))
      .sort((left, right) => left.localeCompare(right));

    let appliedCount = 0;

    for (const file of files) {
      const existing = await migrationClient.query(
        "SELECT 1 FROM schema_migrations WHERE name = $1",
        [file]
      );

      if (existing.rows.length > 0) continue;

      const sql = await fs.readFile(path.join(migrationsDirectory, file), "utf8");

      try {
        await migrationClient.query("BEGIN");
        await migrationClient.query(sql);
        await migrationClient.query(
          "INSERT INTO schema_migrations (name) VALUES ($1)",
          [file]
        );
        await migrationClient.query("COMMIT");
        appliedCount += 1;
        console.log(`Applied migration ${file}.`);
      } catch (error) {
        await migrationClient.query("ROLLBACK").catch(() => {});
        throw error;
      }
    }

    console.log(`Database migration complete. Applied ${appliedCount} migration(s).`);
    return appliedCount;
  } finally {
    if (migrationLockAcquired) {
      await migrationClient.query("SELECT pg_advisory_unlock(741852963)").catch(() => {});
    }
    migrationClient.release();
  }
}

if (process.argv[1]?.endsWith("migrate.js")) {
  migrateDatabase()
    .then(() => pool.end())
    .catch((error) => {
      console.error("Database migration failed:", error.message);
      pool.end().finally(() => process.exit(1));
    });
}
