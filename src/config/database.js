import dotenv from "dotenv";
import pg from "pg";
import fs from "node:fs";

dotenv.config();

const { Pool } = pg;
const databasePort = Number(process.env.DB_PORT || 5432);
if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
  throw new Error("DB_PORT must be an integer between 1 and 65535.");
}
const ssl = process.env.DB_SSL === "true"
  ? {
      rejectUnauthorized: true,
      ...(process.env.DB_SSL_CA
        ? { ca: fs.readFileSync(process.env.DB_SSL_CA, "utf8") }
        : {})
    }
  : undefined;

export const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: databasePort,
  database: process.env.DB_NAME || "spindraw",
  user: process.env.DB_USER || "spindraw",
  password: process.env.DB_PASSWORD,
  ssl,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

export function validateDatabaseConfiguration() {
  if (typeof process.env.DB_PASSWORD !== "string" || process.env.DB_PASSWORD.length === 0) {
    throw new Error("DB_PASSWORD is required; set the PostgreSQL user's password in the environment.");
  }
  if (process.env.DB_SSL !== undefined && !["true", "false"].includes(process.env.DB_SSL)) {
    throw new Error("DB_SSL must be either true or false.");
  }
}

export async function waitForDatabase(options = {}) {
  validateDatabaseConfiguration();
  const retries = Number(options.retries || process.env.DB_RETRY_COUNT || 30);
  const intervalMs = Number(options.intervalMs || process.env.DB_RETRY_INTERVAL_MS || 2000);

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const result = await pool.query("SELECT 1 AS ready");
      if (result.rows[0]?.ready === 1) {
        console.log(`Database connection established on attempt ${attempt}.`);
        return;
      }
    } catch (error) {
      if (error.code === "28P01" || error.code === "28000" ||
          /client password must be a string|password authentication failed|SASL authentication failed/i.test(error.message)) {
        throw new Error("PostgreSQL authentication failed; verify DB_USER and DB_PASSWORD.");
      }
      console.warn(`Database unavailable (attempt ${attempt}/${retries}): ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  throw new Error("Database connection retry limit exceeded.");
}
