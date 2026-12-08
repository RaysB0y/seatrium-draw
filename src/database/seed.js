import { pool } from "../config/database.js";
import { migrateDatabase } from "./migrate.js";
import { readEmployeeSeed } from "./employeeSeed.js";

async function insertEmployees(client, employees, updateExisting) {
  for (const employee of employees) {
    await client.query(
      `INSERT INTO participants
         (badge_id, name, department, total_points, whatsapp_number)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (badge_id) DO ${updateExisting ? `UPDATE SET
         name = EXCLUDED.name,
         department = EXCLUDED.department,
         total_points = EXCLUDED.total_points,
         whatsapp_number = EXCLUDED.whatsapp_number` : "NOTHING"}`,
      [
        employee.badgeId,
        employee.name,
        employee.department,
        employee.totalPoints,
        employee.whatsapp
      ]
    );
  }
}

export async function seedEmployees() {
  const employees = await readEmployeeSeed();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await insertEmployees(client, employees, true);
    await client.query("COMMIT");
    return employees.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function seedEmployeesIfEmpty() {
  const employees = await readEmployeeSeed(undefined, { optional: true });
  if (!employees) return 0;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE participants IN SHARE ROW EXCLUSIVE MODE");
    const existing = await client.query("SELECT EXISTS (SELECT 1 FROM participants) AS has_employees");
    if (existing.rows[0].has_employees) {
      await client.query("COMMIT");
      return 0;
    }

    await insertEmployees(client, employees, false);
    await client.query("COMMIT");
    return employees.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1]?.endsWith("seed.js")) {
  migrateDatabase()
    .then(() => seedEmployees())
    .then((count) => {
      console.log(`Seed synchronized ${count} employee records.`);
      return pool.end();
    })
    .catch((error) => {
      console.error("Employee seed failed:", error.message);
      pool.end().finally(() => process.exit(1));
    });
}
