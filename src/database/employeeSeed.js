import fs from "node:fs/promises";
import path from "node:path";

function optionalText(value, field, rowNumber, maxLength) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new Error(`Employee seed row ${rowNumber}: ${field} must be a string up to ${maxLength} characters.`);
  }
  return value.trim() || null;
}

export function normalizeEmployeeSeed(records) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error("Employee seed must be a non-empty JSON array.");
  }

  const badgeIds = new Set();
  return records.map((record, index) => {
    const rowNumber = index + 1;
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new Error(`Employee seed row ${rowNumber} must be an object.`);
    }

    const badgeId = optionalText(record.badge_id, "badge_id", rowNumber, 30);
    const name = optionalText(record.name, "name", rowNumber, 150);
    const department = optionalText(record.department, "department", rowNumber, 150);
    const whatsapp = optionalText(record.whatsapp_number, "whatsapp_number", rowNumber, 25);
    const totalPoints = record.total_points === undefined ? 30 : record.total_points;

    if (!badgeId || !name) {
      throw new Error(`Employee seed row ${rowNumber} requires badge_id and name.`);
    }
    if (badgeIds.has(badgeId)) {
      throw new Error(`Employee seed row ${rowNumber} repeats badge_id.`);
    }
    badgeIds.add(badgeId);
    if (!Number.isInteger(totalPoints) || totalPoints < 0) {
      throw new Error(`Employee seed row ${rowNumber}: total_points must be a non-negative integer.`);
    }

    return {
      badgeId,
      name,
      department,
      totalPoints,
      whatsapp
    };
  });
}

export function parseEmployeeSeed(json) {
  let records;
  try {
    records = JSON.parse(json);
  } catch {
    throw new Error("Employee seed must contain valid JSON.");
  }
  return normalizeEmployeeSeed(records);
}

export async function readEmployeeSeed(
  filePath = process.env.EMPLOYEE_SEED_FILE || "data/employees.json",
  { optional = false } = {}
) {
  const resolvedPath = path.resolve(filePath);
  let contents;
  try {
    contents = await fs.readFile(resolvedPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      if (optional) return null;
      throw new Error(`Employee seed file not found at ${resolvedPath}. Use dashboard bulk import or provide EMPLOYEE_SEED_FILE.`);
    }
    throw error;
  }
  return parseEmployeeSeed(contents);
}
