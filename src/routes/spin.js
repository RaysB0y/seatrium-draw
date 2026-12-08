import express from "express";
import { pool } from "../config/database.js";
import {
  getDrawingStatus,
  startDraw,
  revealWinner,
  setWinnerStatus,
  resetDrawing
} from "../services/drawingService.js";
import { requireAdminAction, requireAdminAuth } from "../middleware/adminAuth.js";

const router = express.Router();

async function getCandidates(sessionId) {
  return pool.query(
    `SELECT p.id, p.badge_id, p.name, p.department
     FROM participants p
     WHERE NOT EXISTS (
       SELECT 1 FROM spin_winners sw
       WHERE sw.participant_id=p.id
         AND sw.drawing_session_id=$1
         AND (
           sw.status IN ('CLAIMED','FORFEITED')
           OR (sw.status='PENDING' AND sw.revealed_at IS NOT NULL)
         )
     )
     ORDER BY p.name ASC`,
    [sessionId]
  );
}

router.post("/spin", requireAdminAuth, requireAdminAction, async (_request, response, next) => {
  try {
    const result = await startDraw(10000);
    if (result.error) return response.status(400).json({ success:false, message:result.error });
    return response.json({ success:true, winner:result.winner });
  } catch (error) {
    next(error);
  }
});

router.post("/draw/start", requireAdminAuth, requireAdminAction, async (request, response, next) => {
  try {
    const duration = request.body?.duration_ms === undefined ? 10000 : Number(request.body.duration_ms);
    if (!Number.isInteger(duration) || duration < 5000 || duration > 60000) {
      return response.status(400).json({ success:false, message:"Durasi harus antara 5000 dan 60000 ms." });
    }
    const result = await startDraw(duration);
    if (result.error) return response.status(400).json({ success:false, message:result.error });
    return response.json({ success:true, winner:result.winner, duration_ms:duration });
  } catch (error) {
    next(error);
  }
});

router.post("/draw/next", requireAdminAuth, requireAdminAction, async (request, response, next) => {
  try {
    const duration = request.body?.duration_ms === undefined ? 10000 : Number(request.body.duration_ms);
    if (!Number.isInteger(duration) || duration < 5000 || duration > 60000) {
      return response.status(400).json({ success:false, message:"Durasi tidak valid." });
    }
    const status = await getDrawingStatus();
    if (status.pendingWinner) return response.status(409).json({ success:false, message:"Winner belum dikonfirmasi." });
    const result = await startDraw(duration);
    if (result.error) return response.status(400).json({ success:false, message:result.error });
    return response.json({ success:true, winner:result.winner, duration_ms:duration });
  } catch (error) {
    next(error);
  }
});

router.get("/draw/candidates", async (_request, response, next) => {
  try {
    const status = await getDrawingStatus();
    const result = await getCandidates(status.session.id);
    response.json({ success: true, data: result.rows });
  } catch (error) {
    next(error);
  }
});

router.get("/draw/display", async (_request, response, next) => {
  try {
    const status = await getDrawingStatus();
    const candidates = await getCandidates(status.session.id);
    response.json({
      success: true,
      data: { ...status, candidates: candidates.rows }
    });
  } catch (error) {
    next(error);
  }
});

router.get("/draw/status", async (_request, response, next) => {
  try {
    response.json({ success:true, data:await getDrawingStatus() });
  } catch (error) {
    next(error);
  }
});

router.post("/draw/reset", requireAdminAuth, requireAdminAction, async (_request, response, next) => {
  try {
    await resetDrawing();
    response.json({ success:true, message:"Drawing berhasil direset." });
  } catch (error) {
    next(error);
  }
});

router.post("/reset-winners", requireAdminAuth, requireAdminAction, async (_request, response, next) => {
  try {
    await resetDrawing();
    response.json({ success:true, message:"Semua status pemenang berhasil direset." });
  } catch (error) {
    next(error);
  }
});

router.post("/winners/:id/claim", requireAdminAuth, requireAdminAction, async (request, response, next) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id <= 0) return response.status(400).json({ success:false,message:"Winner ID tidak valid." });
  try {
    const result = await setWinnerStatus(id, "CLAIMED");
    if (!result) return response.status(409).json({ success:false,message:"Winner tidak dapat dikonfirmasi." });
    response.json({ success:true, data:result });
  } catch (error) {
    next(error);
  }
});

router.post("/winners/:id/forfeit", requireAdminAuth, requireAdminAction, async (request, response, next) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id <= 0) return response.status(400).json({ success:false,message:"Winner ID tidak valid." });
  try {
    const result = await setWinnerStatus(id, "FORFEITED");
    if (!result) return response.status(409).json({ success:false,message:"Winner tidak dapat di-forfeit." });
    response.json({ success:true, data:result });
  } catch (error) {
    next(error);
  }
});

router.get("/winners", async (_request, response, next) => {
  try {
    const status = await getDrawingStatus();
    response.json({ success:true, data:{ winners:status.winners, statistics:status.statistics } });
  } catch (error) {
    next(error);
  }
});

router.post("/winners/:id/reveal", requireAdminAction, async (request, response, next) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return response.status(400).json({ success: false, message: "Winner ID tidak valid." });
  }
  try {
    const result = await revealWinner(id);
    if (!result) {
      return response.status(404).json({ success: false, message: "Winner tidak ditemukan." });
    }
    if (result.error) {
      return response.status(409).json({ success: false, message: result.error });
    }
    return response.json({ success: true, data: result });
  } catch (error) {
    return next(error);
  }
});

router.get("/draw/settings", async (_request, response, next) => {
  try {
    const result = await pool.query(
      "SELECT duration_ms, music_volume, effects_volume, audio_muted FROM drawing_settings WHERE id=1"
    );
    response.json({
      success: true,
      data: {
        duration_ms: result.rows[0]?.duration_ms || 10000,
        audio_settings: {
          music_volume: Number(result.rows[0]?.music_volume ?? 0.38),
          effects_volume: Number(result.rows[0]?.effects_volume ?? 0.72),
          muted: result.rows[0]?.audio_muted ?? false
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

router.put("/draw/settings", requireAdminAuth, requireAdminAction, async (request, response, next) => {
  const duration = Number(request.body?.duration_ms);
  if (!Number.isInteger(duration) || duration < 5000 || duration > 60000) {
    return response.status(400).json({ success:false,message:"Durasi harus antara 5000 dan 60000 ms." });
  }
  try {
    await pool.query(
      `INSERT INTO drawing_settings (id,duration_ms,updated_at)
       VALUES (1,$1,CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET duration_ms=EXCLUDED.duration_ms,updated_at=CURRENT_TIMESTAMP`,
      [duration]
    );
    response.json({ success:true, data:{duration_ms:duration} });
  } catch (error) {
    next(error);
  }
});

router.put("/draw/audio-settings", requireAdminAuth, requireAdminAction, async (request, response, next) => {
  const { music_volume: musicVolume, effects_volume: effectsVolume, muted } = request.body || {};
  if (
    typeof musicVolume !== "number" || !Number.isFinite(musicVolume) || musicVolume < 0 || musicVolume > 1 ||
    typeof effectsVolume !== "number" || !Number.isFinite(effectsVolume) || effectsVolume < 0 || effectsVolume > 1 ||
    typeof muted !== "boolean"
  ) {
    return response.status(400).json({
      success: false,
      message: "Pengaturan audio tidak valid."
    });
  }
  try {
    const result = await pool.query(
      `INSERT INTO drawing_settings
         (id, music_volume, effects_volume, audio_muted, updated_at)
       VALUES (1,$1,$2,$3,CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE
       SET music_volume=EXCLUDED.music_volume,
           effects_volume=EXCLUDED.effects_volume,
           audio_muted=EXCLUDED.audio_muted,
           updated_at=CURRENT_TIMESTAMP
       RETURNING music_volume, effects_volume, audio_muted`,
      [musicVolume, effectsVolume, muted]
    );
    response.json({
      success: true,
      data: {
        audio_settings: {
          music_volume: Number(result.rows[0].music_volume),
          effects_volume: Number(result.rows[0].effects_volume),
          muted: result.rows[0].audio_muted
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
