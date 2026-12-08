import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const { Client } = pg;
const adminUser = "test-admin";
const adminPassword = "integration-test-password-2026";
const authHeader = `Basic ${Buffer.from(`${adminUser}:${adminPassword}`).toString("base64")}`;
const actionHeaders = {
  Authorization: authHeader,
  "Content-Type": "application/json",
  "X-Requested-With": "GlobalComplianceAdmin"
};
const databaseConfig = {
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "spindraw",
  password: process.env.DB_PASSWORD,
  connectionTimeoutMillis: 5000
};

async function waitForServer(url, child, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error("Test server exited before becoming ready.");
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Test server did not become ready at ${url}.`);
}

async function request(baseUrl, path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  const stopped = await Promise.race([
    exited.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 5000))
  ]);
  if (!stopped) {
    const forcedExit = once(child, "exit");
    child.kill("SIGKILL");
    await forcedExit;
  }
}

test("isolated app routes protect admin actions and preserve drawing lifecycle", { timeout: 90000 }, async () => {
  const databaseName = `spin_draw_test_${process.pid}_${randomBytes(4).toString("hex")}`;
  const adminClient = new Client({ ...databaseConfig, database: "postgres" });
  let child;
  let testClient;
  let seedDirectory;
  let databaseCreated = false;

  try {
    seedDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "spin-draw-seed-test-"));
    const seedFile = path.join(seedDirectory, "employees.json");
    await fs.writeFile(seedFile, JSON.stringify([{
      badge_id: "AUTO-SEED-TEST",
      name: "Temporary Seed Employee",
      department: "Test",
      total_points: 30,
      whatsapp_number: ""
    }]), "utf8");

    await adminClient.connect();
    await adminClient.query(`CREATE DATABASE "${databaseName}"`);
    databaseCreated = true;

    const port = String(34000 + randomInt(25000));
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ["server.js"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: port,
        DB_NAME: databaseName,
        DB_RETRY_COUNT: "15",
        DB_RETRY_INTERVAL_MS: "250",
        EMPLOYEE_SEED_FILE: seedFile,
        ADMIN_USER: adminUser,
        ADMIN_PASSWORD: adminPassword,
        NODE_ENV: "production"
      },
      stdio: "ignore"
    });

    await waitForServer(`${baseUrl}/healthz`, child);
    const healthResponse = await request(baseUrl, "/healthz");
    assert.match(healthResponse.headers.get("x-request-id"), /^[0-9a-f-]{36}$/i);
    testClient = new Client({ ...databaseConfig, database: databaseName });
    await testClient.connect();
    const autoSeededEmployee = await testClient.query(
      "SELECT badge_id, name FROM participants WHERE badge_id='AUTO-SEED-TEST'"
    );
    assert.deepEqual(autoSeededEmployee.rows[0], {
      badge_id: "AUTO-SEED-TEST",
      name: "Temporary Seed Employee"
    });
    await testClient.query("DELETE FROM participants WHERE badge_id='AUTO-SEED-TEST'");

    for (const path of ["/", "/dashboard", "/dashboard.html", "/index.html"]) {
      const response = await request(baseUrl, path);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(html, /GLOBAL\s*<span>COMPLIANCE<\/span>/);
      assert.match(html, /id="participantList"/);
      assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
    }

    const drawResponse = await request(baseUrl, "/draw.html");
    assert.equal(drawResponse.status, 200);
    const drawHtml = await drawResponse.text();
    assert.match(drawHtml, /READY TO DRAW/);
    assert.match(drawHtml, /href="\/draw\.html\?display=1"[^>]*>Open Display/);
    assert.match(drawHtml, /drawEligibleSummary/);
    assert.match(drawHtml, /id="durationSelect" type="number" min="5" max="60" step="1" value="10"/);
    assert.match(drawHtml, /id="displayStart" class="display-start-button" type="button" disabled>START DRAW/);
    assert.doesNotMatch(drawHtml, /id="startDrawAdmin"/);
    const displayMarkup = drawHtml.slice(drawHtml.indexOf('id="displayPage"'), drawHtml.indexOf('id="confirmModal"'));
    assert.doesNotMatch(displayMarkup, /durationSelect|musicVolume|effectsVolume|displayMute/);
    assert.match(displayMarkup, /id="winnerRevealBadge"/);
    assert.match(displayMarkup, /id="winnerRevealDepartment"/);

    const serviceWorkerResponse = await request(baseUrl, "/sw.js");
    assert.equal(serviceWorkerResponse.status, 200);
    assert.match(await serviceWorkerResponse.text(), /registration\.unregister/);

    const cssResponse = await request(baseUrl, "/css/style.css");
    assert.equal(cssResponse.status, 200);
    const css = await cssResponse.text();
    assert.match(css, /\.brand img\s*\{/);
    assert.match(css, /\.dashboard\s*\{/);
    assert.match(css, /\.draw-admin-shell\s*\{/);

    const confettiResponse = await request(baseUrl, "/libs/confetti.browser.js");
    assert.equal(confettiResponse.status, 200);
    assert.match(await confettiResponse.text(), /confetti/);
    for (const audioFile of ["intro.mp3", "draw.mp3", "winner.mp3"]) {
      const audioResponse = await request(baseUrl, `/audio/${audioFile}`);
      assert.equal(audioResponse.status, 200);
      assert.match(audioResponse.headers.get("content-type"), /audio\/mpeg/);
    }

    const anonymousParticipants = await request(baseUrl, "/api/participants");
    assert.equal(anonymousParticipants.status, 401);
    assert.match(anonymousParticipants.headers.get("x-request-id"), /^[0-9a-f-]{36}$/i);
    const anonymousDraw = await request(baseUrl, "/api/draw/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duration_ms: 5000 })
    });
    assert.equal(anonymousDraw.status, 401);

    const missingCsrfHeader = await request(baseUrl, "/api/draw/reset", {
      method: "POST",
      headers: { Authorization: authHeader, "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(missingCsrfHeader.status, 403);

    const employees = Array.from({ length: 4 }, (_value, index) => ({
      badge_id: `TEST-${index + 1}`,
      name: `Test Employee ${index + 1}`,
      department: "Test",
      total_points: 30,
      whatsapp_number: `TEST-PHONE-${index + 1}`
    }));
    const createEmployees = await request(baseUrl, "/api/participants", {
      method: "POST",
      headers: actionHeaders,
      body: JSON.stringify({ participants: employees })
    });
    assert.equal(createEmployees.status, 200);
    const duplicateEmployees = await request(baseUrl, "/api/participants", {
      method: "POST",
      headers: actionHeaders,
      body: JSON.stringify({
        participants: [
          { ...employees[0], name: "Duplicate One" },
          { ...employees[0], name: "Duplicate Two" }
        ]
      })
    });
    assert.equal(duplicateEmployees.status, 400);

    const publicCandidates = await request(baseUrl, "/api/draw/candidates");
    assert.equal(publicCandidates.status, 200);
    const publicCandidateData = await publicCandidates.json();
    assert.equal(publicCandidateData.data.length, employees.length);
    assert.equal("whatsapp_number" in publicCandidateData.data[0], false);
    assert.equal("total_points" in publicCandidateData.data[0], false);
    const displayDataResponse = await request(baseUrl, "/api/draw/display");
    assert.equal(displayDataResponse.status, 200);
    const displayData = (await displayDataResponse.json()).data;
    assert.equal(displayData.candidates.length, employees.length);
    assert.equal(displayData.statistics.eligibleEmployees, employees.length);

    const defaultSettings = await request(baseUrl, "/api/draw/settings");
    const defaultSettingsData = (await defaultSettings.json()).data;
    assert.equal(defaultSettingsData.duration_ms, 10000);
    assert.deepEqual(defaultSettingsData.audio_settings, {
      music_volume: 0.38,
      effects_volume: 0.72,
      muted: false
    });
    const audioSettingsResponse = await request(baseUrl, "/api/draw/audio-settings", {
      method: "PUT",
      headers: actionHeaders,
      body: JSON.stringify({ music_volume: 0.25, effects_volume: 0.6, muted: true })
    });
    assert.equal(audioSettingsResponse.status, 200);
    const persistedAudio = (await (await request(baseUrl, "/api/draw/display")).json()).data.audioSettings;
    assert.deepEqual(persistedAudio, {
      musicVolume: 0.25,
      effectsVolume: 0.6,
      muted: true
    });
    const invalidAudioSettings = await request(baseUrl, "/api/draw/audio-settings", {
      method: "PUT",
      headers: actionHeaders,
      body: JSON.stringify({ music_volume: 1.1, effects_volume: 0.6, muted: true })
    });
    assert.equal(invalidAudioSettings.status, 400);
    const settingsResponse = await request(baseUrl, "/api/draw/settings", {
      method: "PUT",
      headers: actionHeaders,
      body: JSON.stringify({ duration_ms: 60000 })
    });
    assert.equal(settingsResponse.status, 200);
    const invalidSettingsResponse = await request(baseUrl, "/api/draw/settings", {
      method: "PUT",
      headers: actionHeaders,
      body: JSON.stringify({ duration_ms: 60001 })
    });
    assert.equal(invalidSettingsResponse.status, 400);

    const concurrentDraws = await Promise.all([
      request(baseUrl, "/api/draw/start", {
        method: "POST",
        headers: actionHeaders,
        body: JSON.stringify({ duration_ms: 5000 })
      }),
      request(baseUrl, "/api/draw/start", {
        method: "POST",
        headers: actionHeaders,
        body: JSON.stringify({ duration_ms: 5000 })
      })
    ]);
    assert.deepEqual(concurrentDraws.map((response) => response.status).sort(), [200, 400]);
    const firstDraw = await concurrentDraws.find((response) => response.status === 200).json();
    const firstWinnerId = firstDraw.winner.winner_id;
    assert.ok(firstWinnerId);
    assert.deepEqual(firstDraw.winner, { winner_id: firstWinnerId, status: "PENDING" });
    const pendingDrawStatus = (await (await request(baseUrl, "/api/draw/status")).json()).data;
    assert.equal(pendingDrawStatus.pendingWinner.id, firstWinnerId);
    assert.equal(pendingDrawStatus.statistics.eligibleEmployees, employees.length);
    const hiddenWinner = pendingDrawStatus.winners.find((winner) => winner.id === firstWinnerId);
    assert.equal(hiddenWinner.name, null);
    assert.equal(hiddenWinner.badge_id, null);
    assert.equal(hiddenWinner.participant_id, null);
    assert.equal(hiddenWinner.revealed_at, null);
    assert.equal(
      hiddenWinner.animation_duration_ms,
      5000
    );
    const maskedDashboardData = await request(baseUrl, "/api/participants", {
      headers: { Authorization: authHeader }
    });
    const maskedDashboard = (await maskedDashboardData.json()).data;
    assert.equal(maskedDashboard.activeParticipants.length, employees.length);
    assert.equal(maskedDashboard.winners.find((winner) => winner.winner_id === firstWinnerId).name, null);
    const candidatesDuringSpin = await request(baseUrl, "/api/draw/candidates");
    assert.equal((await candidatesDuringSpin.json()).data.length, employees.length);

    const earlyReveal = await request(baseUrl, `/api/winners/${firstWinnerId}/reveal`, {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(earlyReveal.status, 409);
    const earlyClaim = await request(baseUrl, `/api/winners/${firstWinnerId}/claim`, {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(earlyClaim.status, 409);
    await testClient.query(
      "UPDATE spin_winners SET reveal_after=CURRENT_TIMESTAMP-INTERVAL '1 second' WHERE id=$1",
      [firstWinnerId]
    );
    const revealResponse = await request(baseUrl, `/api/winners/${firstWinnerId}/reveal`, {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(revealResponse.status, 200);
    const revealedWinner = (await revealResponse.json()).data;
    assert.equal(revealedWinner.id, firstWinnerId);
    assert.ok(revealedWinner.name);
    const firstParticipantId = revealedWinner.participant_id;
    const revealedStatus = (await (await request(baseUrl, "/api/draw/status")).json()).data;
    const stillMaskedWinner = revealedStatus.winners.find((winner) => winner.id === firstWinnerId);
    assert.equal(stillMaskedWinner.name, null);
    assert.ok(stillMaskedWinner.revealed_at);
    const revealedDashboardData = await request(baseUrl, "/api/participants", {
      headers: { Authorization: authHeader }
    });
    const revealedDashboard = (await revealedDashboardData.json()).data;
    assert.equal(revealedDashboard.winners.find((winner) => winner.winner_id === firstWinnerId).name, null);
    const candidatesAfterReveal = await request(baseUrl, "/api/draw/candidates");
    assert.equal((await candidatesAfterReveal.json()).data.length, employees.length - 1);

    const claimResponse = await request(baseUrl, `/api/winners/${firstWinnerId}/claim`, {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(claimResponse.status, 200);

    const secondDrawResponse = await request(baseUrl, "/api/draw/start", {
      method: "POST",
      headers: actionHeaders,
      body: JSON.stringify({ duration_ms: 5000 })
    });
    assert.equal(secondDrawResponse.status, 200);
    const secondDraw = await secondDrawResponse.json();
    const secondWinnerId = secondDraw.winner.winner_id;
    await testClient.query(
      "UPDATE spin_winners SET reveal_after=CURRENT_TIMESTAMP-INTERVAL '1 second' WHERE id=$1",
      [secondWinnerId]
    );
    const secondReveal = await request(baseUrl, `/api/winners/${secondWinnerId}/reveal`, {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(secondReveal.status, 200);
    const secondWinner = (await secondReveal.json()).data;
    assert.notEqual(secondWinner.participant_id, firstParticipantId);
    const forfeitResponse = await request(baseUrl, `/api/winners/${secondWinnerId}/forfeit`, {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(forfeitResponse.status, 200);

    const statusResponse = await request(baseUrl, "/api/draw/status");
    const status = (await statusResponse.json()).data;
    assert.equal(status.statistics.totalWinners, 2);
    assert.equal(status.statistics.claimedWinners, 1);
    assert.equal(status.statistics.forfeitedWinners, 1);

    const auditBeforeReset = await testClient.query("SELECT COUNT(*)::int AS count FROM drawing_audit");
    assert.equal(auditBeforeReset.rows[0].count, 2);
    const resetResponse = await request(baseUrl, "/api/draw/reset", {
      method: "POST",
      headers: actionHeaders,
      body: "{}"
    });
    assert.equal(resetResponse.status, 200);
    const resetStatus = (await (await request(baseUrl, "/api/draw/status")).json()).data;
    assert.equal(resetStatus.statistics.totalWinners, 0);
    assert.equal(resetStatus.statistics.eligibleEmployees, employees.length);

    const deleteWinnerParticipant = await request(baseUrl, `/api/participants/${firstParticipantId}`, {
      method: "DELETE",
      headers: actionHeaders
    });
    assert.equal(deleteWinnerParticipant.status, 200);
    const retainedAudit = await testClient.query(
      "SELECT participant_id, badge_id FROM drawing_audit ORDER BY id LIMIT 1"
    );
    assert.equal(retainedAudit.rows.length, 1);
    assert.equal(retainedAudit.rows[0].participant_id, null);
    assert.ok(retainedAudit.rows[0].badge_id);

    await testClient.query(`
      CREATE FUNCTION fail_test_audit_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected test failure';
      END;
      $$;
      CREATE TRIGGER fail_test_audit_insert
      BEFORE INSERT ON drawing_audit
      FOR EACH ROW EXECUTE FUNCTION fail_test_audit_insert();
    `);
    const failedDraw = await request(baseUrl, "/api/draw/start", {
      method: "POST",
      headers: actionHeaders,
      body: JSON.stringify({ duration_ms: 5000 })
    });
    assert.equal(failedDraw.status, 500);
    const activeSession = await testClient.query(
      "SELECT id FROM drawing_sessions WHERE status='ACTIVE'"
    );
    const rolledBackWinner = await testClient.query(
      "SELECT COUNT(*)::int AS count FROM spin_winners WHERE drawing_session_id=$1",
      [activeSession.rows[0].id]
    );
    assert.equal(rolledBackWinner.rows[0].count, 0);
    await testClient.query(`
      DROP TRIGGER fail_test_audit_insert ON drawing_audit;
      DROP FUNCTION fail_test_audit_insert();
    `);

    const dashboardPayloadResponse = await request(baseUrl, "/api/participants", {
      headers: { Authorization: authHeader }
    });
    assert.equal(dashboardPayloadResponse.status, 200);
    const dashboardPayload = await dashboardPayloadResponse.json();
    assert.equal(dashboardPayload.data.participants.length, employees.length - 1);
    assert.ok("whatsapp_number" in dashboardPayload.data.participants[0]);

    await stopChild(child);
    child = null;
    const localPort = String(34000 + randomInt(25000));
    const localBaseUrl = `http://127.0.0.1:${localPort}`;
    child = spawn(process.execPath, ["server.js"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: localPort,
        DB_NAME: databaseName,
        DB_RETRY_COUNT: "15",
        DB_RETRY_INTERVAL_MS: "250",
        EMPLOYEE_SEED_FILE: seedFile,
        ADMIN_USER: "",
        ADMIN_PASSWORD: "",
        NODE_ENV: "development"
      },
      stdio: "ignore"
    });
    await waitForServer(`${localBaseUrl}/healthz`, child);
    const localhostDisplay = await request(`http://localhost:${localPort}`, "/draw.html?display=1");
    assert.equal(localhostDisplay.status, 200);
    assert.match(localhostDisplay.headers.get("cache-control"), /no-store/);
    const localParticipants = await request(localBaseUrl, "/api/participants");
    assert.equal(localParticipants.status, 200);
  } finally {
    await stopChild(child);
    if (testClient) await testClient.end();
    if (databaseCreated) {
      await adminClient.query(`DROP DATABASE "${databaseName}"`);
    }
    await adminClient.end();
    if (seedDirectory) await fs.rm(seedDirectory, { recursive: true, force: true });
  }
});
