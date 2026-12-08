import express from "express";
import { pool } from "../config/database.js";
import { requireAdminAction, requireAdminAuth } from "../middleware/adminAuth.js";

const router = express.Router();
router.use("/participants", requireAdminAuth);

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validateParticipant(participant) {
  const badgeId = cleanText(participant.badge_id);
  const name = cleanText(participant.name);
  const department = cleanText(participant.department);
  const whatsapp = cleanText(participant.whatsapp_number);
  const totalPoints = participant.total_points === undefined || participant.total_points === null
    ? 30
    : Number(participant.total_points);

  if (!badgeId || badgeId.length > 30) throw new Error("badge_id wajib diisi dan maksimal 30 karakter.");
  if (!name || name.length > 150) throw new Error("name wajib diisi dan maksimal 150 karakter.");
  if (department.length > 150) throw new Error("department maksimal 150 karakter.");
  if (whatsapp.length > 25) throw new Error("whatsapp_number maksimal 25 karakter.");
  if (!Number.isInteger(totalPoints) || totalPoints < 0) throw new Error("total_points harus berupa bilangan bulat tidak negatif.");

  return { badgeId, name, department: department || null, totalPoints, whatsapp: whatsapp || null };
}

router.get("/participants/list", async (_request, response, next) => {
  try {
    const result = await pool.query(
      `SELECT id, badge_id, name, department, total_points, whatsapp_number
       FROM participants
       ORDER BY name ASC`
    );
    response.json({ success: true, data: { participants: result.rows } });
  } catch (error) {
    next(error);
  }
});

router.get("/participants", async (_request, response, next) => {
  try {
    const [participantsResult, activeResult, winnersResult, countResult] = await Promise.all([
      pool.query(`SELECT id, badge_id, name, department, total_points, whatsapp_number
                  FROM participants ORDER BY name ASC`),
      pool.query(`SELECT p.id, p.badge_id, p.name, p.department, p.total_points, p.whatsapp_number
                  FROM participants p
                  WHERE NOT EXISTS (
                    SELECT 1 FROM spin_winners sw
                    WHERE sw.participant_id = p.id
                      AND sw.drawing_session_id = (
                        SELECT id FROM drawing_sessions WHERE status='ACTIVE' ORDER BY id DESC LIMIT 1
                      )
                      AND (
                        sw.status IN ('CLAIMED','FORFEITED')
                        OR (sw.status='PENDING' AND sw.revealed_at IS NOT NULL)
                      )
                  )
                  ORDER BY p.name ASC`),
      pool.query(`SELECT p.id,
                         CASE WHEN sw.status <> 'PENDING' THEN p.badge_id END AS badge_id,
                         CASE WHEN sw.status <> 'PENDING' THEN p.name END AS name,
                         CASE WHEN sw.status <> 'PENDING' THEN p.department END AS department,
                         sw.id AS winner_id, sw.status, sw.won_at, sw.revealed_at,
                         sw.claimed_at, sw.forfeited_at
                  FROM spin_winners sw
                  JOIN participants p ON p.id = sw.participant_id
                  WHERE sw.drawing_session_id = (
                    SELECT id FROM drawing_sessions WHERE status='ACTIVE' ORDER BY id DESC LIMIT 1
                  )
                  ORDER BY sw.won_at DESC, sw.id DESC`),
      pool.query(`SELECT
                    (SELECT COUNT(*) FROM participants) AS total,
                    (SELECT COUNT(*) FROM participants p
                     WHERE NOT EXISTS (
                       SELECT 1 FROM spin_winners sw
                       WHERE sw.participant_id = p.id
                         AND sw.drawing_session_id = (
                           SELECT id FROM drawing_sessions WHERE status='ACTIVE' ORDER BY id DESC LIMIT 1
                         )
                         AND (
                           sw.status IN ('CLAIMED','FORFEITED')
                           OR (sw.status='PENDING' AND sw.revealed_at IS NOT NULL)
                         )
                     )) AS active,
                    (SELECT COUNT(*) FROM spin_winners sw
                     WHERE sw.drawing_session_id = (
                       SELECT id FROM drawing_sessions WHERE status='ACTIVE' ORDER BY id DESC LIMIT 1
                     )) AS winners`)
    ]);

    const counts = countResult.rows[0];
    response.json({
      success: true,
      data: {
        participants: participantsResult.rows,
        activeParticipants: activeResult.rows,
        winners: winnersResult.rows,
        statistics: {
          totalParticipants: Number(counts.total),
          activeParticipants: Number(counts.active),
          totalWinners: Number(counts.winners)
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

router.post("/participants", requireAdminAction, async (request, response, next) => {
  const entries = Array.isArray(request.body?.participants)
    ? request.body.participants
    : null;

  if (!entries) {
    return response.status(400).json({ success: false, message: "Field participants wajib berupa array." });
  }
  if (entries.length === 0) {
    return response.status(400).json({ success: false, message: "Minimal satu peserta diperlukan." });
  }

  let validated;
  try {
    validated = entries.map(validateParticipant);
    const badgeIds = new Set();
    for (const employee of validated) {
      if (badgeIds.has(employee.badgeId)) {
        return response.status(400).json({
          success: false,
          message: "badge_id tidak boleh duplikat dalam satu import."
        });
      }
      badgeIds.add(employee.badgeId);
    }
  } catch (error) {
    if (error.message && !error.code) {
      return response.status(400).json({ success: false, message: error.message });
    }
    return next(error);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const records = [];

    for (const employee of validated) {
      const result = await client.query(
        `INSERT INTO participants
           (badge_id, name, department, total_points, whatsapp_number)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (badge_id) DO UPDATE SET
           name = EXCLUDED.name,
           department = EXCLUDED.department,
           total_points = EXCLUDED.total_points,
           whatsapp_number = EXCLUDED.whatsapp_number
         RETURNING id, badge_id, name, department, total_points, whatsapp_number`,
        [employee.badgeId, employee.name, employee.department, employee.totalPoints, employee.whatsapp]
      );
      records.push(result.rows[0]);
    }

    await client.query("COMMIT");
    return response.status(200).json({ success: true, data: records });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error.message && !error.code) {
      return response.status(400).json({ success: false, message: error.message });
    }
    return next(error);
  } finally {
    client.release();
  }
});

router.put("/participants/:id", requireAdminAction, async (request, response, next) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return response.status(400).json({ success:false, message:"ID peserta tidak valid." });
  }
  const client = await pool.connect();
  try {
    const validated = validateParticipant(request.body);
    await client.query("BEGIN");
    const result = await client.query(
      `UPDATE participants
       SET badge_id=$1, name=$2, department=$3, total_points=$4, whatsapp_number=$5
       WHERE id=$6
       RETURNING id, badge_id, name, department, total_points, whatsapp_number`,
      [validated.badgeId, validated.name, validated.department, validated.totalPoints, validated.whatsapp, id]
    );
    await client.query("COMMIT");
    if (result.rowCount === 0) return response.status(404).json({ success:false,message:"Peserta tidak ditemukan." });
    return response.json({ success:true, data:result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error.message && !error.code) return response.status(400).json({ success:false,message:error.message });
    next(error);
  } finally {
    client.release();
  }
});

router.delete("/participants/:id", requireAdminAction, async (request, response, next) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return response.status(400).json({ success: false, message: "ID peserta tidak valid." });
  }

  try {
    const result = await pool.query(
      "DELETE FROM participants WHERE id = $1 RETURNING id",
      [id]
    );
    if (result.rowCount === 0) {
      return response.status(404).json({ success: false, message: "Peserta tidak ditemukan." });
    }
    return response.json({ success: true, message: "Peserta berhasil dihapus." });
  } catch (error) {
    next(error);
  }
});

router.delete("/participants", requireAdminAction, async (_request, response, next) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM spin_winners");
    await client.query("DELETE FROM participants");
    await client.query("ALTER SEQUENCE participants_id_seq RESTART WITH 1");
    await client.query("ALTER SEQUENCE spin_winners_id_seq RESTART WITH 1");
    await client.query("COMMIT");
    return response.json({
      success: true,
      message: "Semua peserta dan riwayat pemenang berhasil dihapus; audit drawing tetap tersimpan."
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

export default router;
