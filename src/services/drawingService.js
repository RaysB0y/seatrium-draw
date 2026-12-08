import { randomInt } from "node:crypto";
import { pool } from "../config/database.js";

async function getActiveSession(client) {
  const result = await client.query(
    `SELECT * FROM drawing_sessions
     WHERE status = 'ACTIVE'
     ORDER BY id DESC LIMIT 1 FOR UPDATE`
  );

  if (result.rows.length > 0) return result.rows[0];

  const created = await client.query(
    `INSERT INTO drawing_sessions (name, status)
     VALUES ('GLOBAL COMPLIANCE', 'ACTIVE')
     RETURNING *`
  );
  return created.rows[0];
}

export async function getDrawingStatus() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const session = await getActiveSession(client);
    const stats = await client.query(`SELECT
        (SELECT COUNT(*) FROM participants) AS total,
        (SELECT COUNT(*) FROM participants p
         WHERE NOT EXISTS (
           SELECT 1 FROM spin_winners sw
           WHERE sw.participant_id=p.id
             AND sw.drawing_session_id=$1
             AND (
               sw.status IN ('CLAIMED','FORFEITED')
               OR (sw.status='PENDING' AND sw.revealed_at IS NOT NULL)
             )
         )) AS eligible,
        (SELECT COUNT(*) FROM spin_winners WHERE drawing_session_id=$1) AS winners,
        (SELECT COUNT(*) FROM spin_winners WHERE drawing_session_id=$1 AND status='CLAIMED') AS claimed,
        (SELECT COUNT(*) FROM spin_winners WHERE drawing_session_id=$1 AND status='FORFEITED') AS forfeited`,
      [session.id]);
    const winners = await client.query(`SELECT sw.id,
                           CASE WHEN sw.status <> 'PENDING' THEN p.id END AS participant_id,
                           CASE WHEN sw.status <> 'PENDING' THEN p.badge_id END AS badge_id,
                           CASE WHEN sw.status <> 'PENDING' THEN p.name END AS name,
                           CASE WHEN sw.status <> 'PENDING' THEN p.department END AS department,
                           sw.status, sw.won_at, sw.animation_duration_ms, sw.revealed_at,
                           sw.claimed_at, sw.forfeited_at
                    FROM spin_winners sw
                    JOIN participants p ON p.id=sw.participant_id
                    WHERE sw.drawing_session_id=$1
                    ORDER BY sw.won_at DESC, sw.id DESC`,
      [session.id]);
    const pending = await client.query(`SELECT sw.id, sw.animation_duration_ms, sw.revealed_at
                    FROM spin_winners sw
                    WHERE sw.drawing_session_id=$1 AND sw.status='PENDING'
                    LIMIT 1`,
      [session.id]);
    const settings = await client.query(
      "SELECT duration_ms, music_volume, effects_volume, audio_muted FROM drawing_settings WHERE id=1"
    );
    await client.query("COMMIT");
    const counts = stats.rows[0];
    return {
      session,
      statistics: {
        totalEmployees: Number(counts.total),
        eligibleEmployees: Number(counts.eligible),
        totalWinners: Number(counts.winners),
        claimedWinners: Number(counts.claimed),
        forfeitedWinners: Number(counts.forfeited),
        pendingWinners: Number(counts.winners) - Number(counts.claimed) - Number(counts.forfeited)
      },
      winners: winners.rows,
      pendingWinner: pending.rows[0] || null,
      durationMs: settings.rows[0]?.duration_ms || 10000,
      audioSettings: {
        musicVolume: Number(settings.rows[0]?.music_volume ?? 0.38),
        effectsVolume: Number(settings.rows[0]?.effects_volume ?? 0.72),
        muted: settings.rows[0]?.audio_muted ?? false
      }
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function startDraw(durationMs) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const session = await getActiveSession(client);

    const pending = await client.query(
      `SELECT id FROM spin_winners
       WHERE drawing_session_id=$1 AND status='PENDING'
       LIMIT 1`,
      [session.id]
    );
    if (pending.rows.length > 0) {
      await client.query("ROLLBACK");
      return { error: "Undian sebelumnya belum diselesaikan. Pemenang harus di-claim atau di-forfeit dahulu." };
    }

    const eligible = await client.query(
      `SELECT p.id, p.badge_id, p.name, p.department, p.total_points
       FROM participants p
       WHERE NOT EXISTS (
         SELECT 1 FROM spin_winners sw
         WHERE sw.participant_id=p.id
           AND sw.drawing_session_id=$1
           AND sw.status IN ('PENDING','CLAIMED','FORFEITED')
       )
       ORDER BY p.id
       FOR UPDATE OF p`,
      [session.id]
    );

    if (eligible.rows.length === 0) {
      await client.query("ROLLBACK");
      return { error: "Tidak ada peserta eligible untuk diundi." };
    }

    const chosenIndex = randomInt(eligible.rows.length);
    const winner = eligible.rows[chosenIndex];
    const inserted = await client.query(
      `INSERT INTO spin_winners
         (drawing_session_id, participant_id, status, won_at, animation_duration_ms, reveal_after)
       VALUES (
         $1,$2,'PENDING',CURRENT_TIMESTAMP,$3,
         CURRENT_TIMESTAMP + ($3::INTEGER * INTERVAL '1 millisecond')
       )
       RETURNING id, participant_id, status, won_at`,
      [session.id, winner.id, durationMs]
    );
    const winnerRecord = inserted.rows[0];

    await client.query(
      `INSERT INTO drawing_audit
         (drawing_session_id,winner_id,participant_id,badge_id,result_status,animation_duration_ms)
       VALUES ($1,$2,$3,$4,'PENDING',$5)`,
      [session.id, winnerRecord.id, winner.id, winner.badge_id, durationMs]
    );

    await client.query("COMMIT");
    return { winner: { winner_id: winnerRecord.id, status: "PENDING" } };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function revealWinner(winnerId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const session = await getActiveSession(client);
    const result = await client.query(
      `SELECT sw.id, sw.status, sw.revealed_at, sw.won_at,
              COALESCE(sw.animation_duration_ms, 10000) AS animation_duration_ms,
              p.id AS participant_id, p.badge_id, p.name, p.department,
              clock_timestamp() >= COALESCE(
                sw.reveal_after,
                sw.won_at + (COALESCE(sw.animation_duration_ms, 10000) * INTERVAL '1 millisecond')
              ) AS animation_complete
       FROM spin_winners sw
       JOIN participants p ON p.id=sw.participant_id
       WHERE sw.id=$1 AND sw.drawing_session_id=$2 AND sw.status='PENDING'
       FOR UPDATE OF sw`,
      [winnerId, session.id]
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    const winner = result.rows[0];
    if (!winner.revealed_at && !winner.animation_complete) {
      await client.query("ROLLBACK");
      return { error: "Animasi spin belum selesai." };
    }

    const revealed = await client.query(
      `UPDATE spin_winners
       SET revealed_at=COALESCE(revealed_at, clock_timestamp())
       WHERE id=$1
       RETURNING id, status, revealed_at, animation_duration_ms`,
      [winnerId]
    );
    await client.query("COMMIT");
    return {
      id: revealed.rows[0].id,
      participant_id: winner.participant_id,
      badge_id: winner.badge_id,
      name: winner.name,
      department: winner.department,
      status: revealed.rows[0].status,
      revealed_at: revealed.rows[0].revealed_at,
      animation_duration_ms: revealed.rows[0].animation_duration_ms
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function setWinnerStatus(winnerId, status) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const session = await getActiveSession(client);
    const result = await client.query(
      `UPDATE spin_winners
       SET status=$1::VARCHAR,
           claimed_at=CASE WHEN $1::VARCHAR='CLAIMED' THEN CURRENT_TIMESTAMP ELSE claimed_at END,
           forfeited_at=CASE WHEN $1::VARCHAR='FORFEITED' THEN CURRENT_TIMESTAMP ELSE forfeited_at END
       WHERE id=$2 AND drawing_session_id=$3 AND status='PENDING' AND revealed_at IS NOT NULL
       RETURNING id, participant_id, status`,
      [status, winnerId, session.id]
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    const record = result.rows[0];
    await client.query(
      `UPDATE drawing_audit
       SET result_status=$1
       WHERE winner_id=$2`,
      [status, winnerId]
    );

    await client.query("COMMIT");
    return record;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function resetDrawing() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const session = await getActiveSession(client);
    await client.query("DELETE FROM spin_winners WHERE drawing_session_id=$1", [session.id]);
    await client.query(
      "UPDATE drawing_sessions SET status='RESET', reset_at=CURRENT_TIMESTAMP WHERE id=$1",
      [session.id]
    );
    await client.query(
      `INSERT INTO drawing_sessions (name,status)
       VALUES ('GLOBAL COMPLIANCE','ACTIVE')`
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
