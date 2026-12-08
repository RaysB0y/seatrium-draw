import { AudioManager } from "./audio.js?v=20261209-0003";
import { adminFetch } from "./admin-auth.js?v=20261209-0001";

const audio = new AudioManager();
const channel = "BroadcastChannel" in window ? new BroadcastChannel("global-compliance-draw") : null;
const displayMode = new URLSearchParams(window.location.search).get("display") === "1";
let candidates = [];
let activeWinner = null;
let winners = [];
let spinning = false;
let configuredDurationMs = 10000;
let lastAnimatedWinnerId = null;
let confirmAction = null;
let refreshInFlight = false;
let actionInFlight = false;
let lastErrorToastAt = 0;

async function api(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  try {
    const response = await adminFetch(url, {
      ...options,
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
    const payload = await response.json().catch(() => ({
      success: false,
      message: `Respons server tidak valid (HTTP ${response.status}).`
    }));
    if (!response.ok) {
      const error = new Error(payload.message || `Permintaan gagal (HTTP ${response.status}).`);
      error.status = response.status;
      error.requestId = response.headers.get("x-request-id");
      throw error;
    }
    return payload;
  } catch (error) {
    error.requestMethod = method;
    error.requestPath = url;
    throw error;
  }
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 3000);
}

function updateConnectionStatus(selector, message, failed = false) {
  const status = document.querySelector(selector);
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("error", failed);
}

function reportFailure(operation, error) {
  const detail = {
    message: error.message,
    method: error.requestMethod,
    path: error.requestPath,
    status: error.status,
    requestId: error.requestId
  };
  console.error(`[draw] ${operation} failed`, detail);
  const requestId = error.requestId ? ` (request ID: ${error.requestId})` : "";
  const statusText = error.status ? `HTTP ${error.status}` : "network/server";
  updateConnectionStatus(
    displayMode ? "#displayConnectionStatus" : "#drawConnectionStatus",
    `Sync failed (${statusText}). Last successful data is retained.${requestId}`,
    true
  );
  if (Date.now() - lastErrorToastAt > 4000) {
    showToast(`${error.message}${requestId}`);
    lastErrorToastAt = Date.now();
  }
}

function openConfirm(title, message, action) {
  confirmAction = action;
  document.querySelector("#confirmTitle").textContent = title;
  document.querySelector("#confirmMessage").textContent = message;
  const modal = document.querySelector("#confirmModal");
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
}

function closeConfirm() {
  confirmAction = null;
  const modal = document.querySelector("#confirmModal");
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
}

function escapeHtml(value) {
  const element = document.createElement("span");
  element.textContent = String(value ?? "");
  return element.innerHTML;
}

function applyAudioSettings(settings) {
  if (!settings) return;
  const musicVolume = Number(settings.musicVolume);
  const effectsVolume = Number(settings.effectsVolume);
  if (Number.isFinite(musicVolume) && musicVolume >= 0 && musicVolume <= 1) {
    const input = document.querySelector("#musicVolume");
    if (!input || document.activeElement !== input) {
      audio.setMusicVolume(musicVolume);
    }
    if (input && document.activeElement !== input) {
      input.value = String(Math.round(musicVolume * 100));
    }
  }
  if (Number.isFinite(effectsVolume) && effectsVolume >= 0 && effectsVolume <= 1) {
    const input = document.querySelector("#effectsVolume");
    if (!input || document.activeElement !== input) {
      audio.setEffectsVolume(effectsVolume);
    }
    if (input && document.activeElement !== input) {
      input.value = String(Math.round(effectsVolume * 100));
    }
  }
  if (typeof settings.muted === "boolean") {
    const button = document.querySelector("#displayMute");
    if (!button || document.activeElement !== button) {
      audio.setMuted(settings.muted);
    }
    if (button && document.activeElement !== button) {
      button.textContent = audio.muted ? "Unmute Audio" : "Mute Audio";
      button.setAttribute("aria-pressed", String(audio.muted));
    }
  }
}

async function refresh() {
  if (refreshInFlight || (displayMode && spinning) || document.visibilityState === "hidden") return;
  refreshInFlight = true;
  const startedAt = performance.now();
  try {
    let status;
    if (displayMode) {
      const payload = await api("/api/draw/display");
      status = payload.data;
      candidates = status.candidates;
    } else {
      const statusPayload = await api("/api/draw/status");
      status = statusPayload.data;
    }

    configuredDurationMs = status.durationMs || 10000;
    applyAudioSettings(status.audioSettings);
    winners = status.winners;
    activeWinner = status.winners.find((winner) => winner.status === "PENDING") || null;
    const syncedAt = new Date().toLocaleTimeString();
    const elapsedMs = Math.round(performance.now() - startedAt);
    updateConnectionStatus(
      displayMode ? "#displayConnectionStatus" : "#drawConnectionStatus",
      `Connected in ${elapsedMs} ms · Synchronized at ${syncedAt}.`
    );

    if (!displayMode) {
      document.querySelector("#forfeitedCount").textContent = status.statistics.forfeitedWinners;
      document.querySelector("#drawStatusBanner").textContent =
        activeWinner ? (activeWinner.revealed_at ? "WINNER PENDING" : "DRAW IN PROGRESS") : "READY TO DRAW";
      document.querySelector("#drawEligibleSummary").textContent =
        `${status.statistics.eligibleEmployees} eligible participants`;
      document.querySelector("#forfeitAdmin").disabled = !activeWinner || !activeWinner.revealed_at;
      document.querySelector("#forfeitAllButton").disabled =
        !winners.some((winner) => winner.status === "PENDING" && winner.revealed_at);
      const durationSelect = document.querySelector("#durationSelect");
      if (durationSelect && document.activeElement !== durationSelect) {
        durationSelect.value = String(Math.round(configuredDurationMs / 1000));
      }
      renderWinnerTable();
    } else {
      const countdown = document.querySelector("#countdownNumber");
      const startButton = document.querySelector("#displayStart");
      const drawPrompt = document.querySelector("#displayDrawPrompt");
      if (countdown && !spinning) {
        countdown.textContent = String(Math.round(configuredDurationMs / 1000));
      }
      if (startButton) {
        startButton.disabled = actionInFlight || spinning || Boolean(activeWinner) ||
          status.statistics.eligibleEmployees === 0;
      }
      if (drawPrompt && !spinning) {
        drawPrompt.textContent = activeWinner
          ? (activeWinner.revealed_at ? "Winner revealed. Complete the claim or forfeit on Draw Controls." : "Spin in progress. The winner stays hidden until the animation ends.")
          : `${status.statistics.eligibleEmployees} eligible participants.`;
      }
      if (status.winners.length === 0 && lastAnimatedWinnerId !== null) {
        lastAnimatedWinnerId = null;
        document.querySelector("#winnerReveal").hidden = true;
        document.querySelector("#displayHeading").textContent = "Who will be our next lucky winner?";
        document.querySelector("#displayEyebrow").textContent = "LUCKY DRAW";
        document.querySelector("#reelName").textContent = "READY";
      }
      const pendingWinner = status.winners.find((winner) => winner.status === "PENDING");
      if (status.pendingWinner && pendingWinner && lastAnimatedWinnerId !== status.pendingWinner.id) {
        lastAnimatedWinnerId = status.pendingWinner.id;
        if (pendingWinner.revealed_at) {
          try {
            const revealPayload = await api(`/api/winners/${pendingWinner.id}/reveal`, {
              method: "POST",
              body: "{}"
            });
            showRevealedWinner(revealPayload.data);
          } catch (error) {
            lastAnimatedWinnerId = null;
            throw error;
          }
        } else {
          await audio.playDraw();
          await animateDisplay(
            pendingWinner.id,
            pendingWinner.animation_duration_ms || status.pendingWinner.animation_duration_ms ||
              configuredDurationMs
          );
        }
      }
    }
  } catch (error) {
    reportFailure("refresh", error);
  } finally {
    refreshInFlight = false;
  }
}

function renderWinnerTable() {
  const body = document.querySelector("#winnerTableBody");
  if (!body) return;
  if (winners.length === 0) {
    body.innerHTML = `<tr><td class="table-empty" colspan="6">No winners yet</td></tr>`;
    return;
  }

  body.innerHTML = winners.map((winner, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${winner.status === "PENDING" ? "—" : escapeHtml(winner.badge_id)}</td>
      <td>${winner.status === "PENDING" ? "Shown on display only" : escapeHtml(winner.name)}</td>
      <td>-</td>
      <td>${winner.status === "PENDING" ? "-" : escapeHtml(winner.department || "-")}</td>
      <td>
        <div class="table-action">
          ${winner.status === "PENDING" && winner.revealed_at
            ? `<button type="button" data-claim="${winner.id}">Claim</button>
               <button class="forfeit" type="button" data-forfeit="${winner.id}">Forfeit</button>`
            : winner.status === "PENDING"
              ? `<button type="button" disabled>Spinning</button>`
            : `<button type="button" disabled>${winner.status}</button>`}
        </div>
      </td>
    </tr>
  `).join("");

  body.querySelectorAll("[data-claim]").forEach((button) => {
    button.addEventListener("click", () => claimWinner(Number(button.dataset.claim)));
  });
  body.querySelectorAll("[data-forfeit]").forEach((button) => {
    button.addEventListener("click", () => forfeitWinner(Number(button.dataset.forfeit)));
  });
}

async function saveDuration(seconds) {
  const selectedSeconds = Number(seconds);
  if (!Number.isInteger(selectedSeconds) || selectedSeconds < 5 || selectedSeconds > 60) {
    throw new Error("Durasi harus antara 5 dan 60 detik.");
  }
  const duration = selectedSeconds * 1000;
  await api("/api/draw/settings", {
    method: "PUT",
    body: JSON.stringify({ duration_ms: duration })
  });
  configuredDurationMs = duration;
  channel?.postMessage({ type: "duration", durationMs: duration });
  return duration;
}

function prepareDisplayWinner(winner) {
  const reel = document.querySelector("#drawReel");
  reel.classList.remove("spinning");
  document.querySelector("#reelName").textContent = winner.name;
}

function showRevealedWinner(winner) {
  prepareDisplayWinner(winner);
  document.querySelector("#winnerRevealName").textContent = winner.name;
  document.querySelector("#winnerRevealBadge").textContent = `BADGE ID: ${winner.badge_id || "—"}`;
  document.querySelector("#winnerRevealDepartment").textContent =
    `DEPARTMENT: ${winner.department || "—"}`;
  document.querySelector("#winnerReveal").hidden = false;
  document.querySelector("#displayHeading").textContent = "";
  document.querySelector("#displayEyebrow").textContent = "WE HAVE A WINNER";
  document.querySelector("#displayDrawPrompt").textContent =
    "Klik di mana saja untuk kembali. Claim atau forfeit hasil ini di Draw Controls sebelum undian berikutnya.";
  startWinnerCelebration();
}

function startWinnerCelebration() {
  audio.winner();
  if (typeof window.confetti !== "function") return;
  window.confetti({
    particleCount: 240,
    spread: 120,
    origin: { y: .65 },
    colors: ["#153fe9", "#ffffff", "#7c9cfc"]
  });
}

function stopWinnerCelebration() {
  audio.stopWinner();
}

function dismissWinnerReveal() {
  const winnerReveal = document.querySelector("#winnerReveal");
  if (!winnerReveal || winnerReveal.hidden || spinning) return;
  winnerReveal.hidden = true;
  document.querySelector("#displayHeading").textContent = "Who will be our next lucky winner?";
  document.querySelector("#displayEyebrow").textContent = "LUCKY DRAW";
  document.querySelector("#reelName").textContent = "READY";
  document.querySelector("#displayDrawPrompt").textContent = activeWinner
    ? "Claim or forfeit this result on Draw Controls to enable the next draw."
    : `${candidates.length} eligible participants.`;
}

async function animateDisplay(winnerId, durationMs) {
  if (!displayMode || spinning) return;

  spinning = true;
  const reel = document.querySelector("#drawReel");
  const name = document.querySelector("#reelName");
  const countdown = document.querySelector("#displayCountdown");
  const countdownNumber = document.querySelector("#countdownNumber");
  const winnerReveal = document.querySelector("#winnerReveal");
  const startButton = document.querySelector("#displayStart");

  winnerReveal.hidden = true;
  startButton.disabled = true;
  countdown.hidden = false;
  reel.classList.add("spinning");
  reel.style.setProperty("--spin-blur", "5px");
  document.querySelector("#displayHeading").textContent = "Who will be our next lucky winner?";
  document.querySelector("#displayEyebrow").textContent = "LUCKY DRAW";
  document.querySelector("#displayDrawPrompt").textContent = "Spinning… winner remains hidden until the spin ends.";

  const durationSeconds = Math.round(durationMs / 1000);
  let remaining = durationSeconds;
  countdownNumber.textContent = String(remaining);

  const fallback = candidates.length ? candidates.map((item) => item.name) : ["Spinning…"];
  const started = performance.now();
  let index = 0;
  let nextNameChangeAt = started;
  let activeRollAnimation = null;

  function rollToName(nextName, intervalMs) {
    const rollDuration = Math.max(90, intervalMs * 0.82);
    const halfDuration = rollDuration / 2;
    const rollOut = name.animate(
      [
        { transform: "translateY(0)", opacity: 1 },
        { transform: "translateY(-110%)", opacity: 0 }
      ],
      { duration: halfDuration, easing: "cubic-bezier(.55, 0, .8, .25)" }
    );
    activeRollAnimation = rollOut;
    rollOut.onfinish = () => {
      name.textContent = nextName;
      activeRollAnimation = name.animate(
        [
          { transform: "translateY(110%)", opacity: 0 },
          { transform: "translateY(0)", opacity: 1 }
        ],
        { duration: halfDuration, easing: "cubic-bezier(.15, .75, .35, 1)" }
      );
    };
  }

  await new Promise((resolve) => {
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        remaining -= 1;
        countdownNumber.textContent = String(Math.max(1, remaining));
      }
    }, 1000);

    function frame(now) {
      const elapsed = now - started;
      if (elapsed < durationMs) {
        const progress = elapsed / durationMs;
        // Keep fast name changes visually blended, then bring the winner reel
        // into focus as it slows down.
        const blurAmount = 5 * Math.pow(1 - progress, 1.35);
        reel.style.setProperty("--spin-blur", `${blurAmount.toFixed(2)}px`);
        if (now >= nextNameChangeAt) {
          const nextName = fallback[index % fallback.length];
          index += 1;
          const slowdown = Math.max(0, Math.min(1, (progress - 0.18) / 0.82));
          const intervalMs = 120 + 700 * Math.pow(slowdown, 2);
          rollToName(nextName, intervalMs);
          nextNameChangeAt = now + intervalMs;
        }
        requestAnimationFrame(frame);
      } else {
        clearInterval(timer);
        countdown.hidden = true;
        activeRollAnimation?.cancel();
        reel.classList.remove("spinning");
        reel.style.removeProperty("--spin-blur");
        resolve();
      }
    }
    requestAnimationFrame(frame);
  });

  try {
    const revealPayload = await api(`/api/winners/${winnerId}/reveal`, {
      method: "POST",
      body: "{}"
    });
    // Keep the final motion vertical: the last scrolling name rolls away and
    // the winner rolls into the reel slowly, like a lottery drum landing.
    reel.classList.add("spinning");
    reel.style.setProperty("--spin-blur", "1.5px");
    const rollOut = name.animate(
      [
        { transform: "translateY(0)", opacity: 1, filter: "blur(1.5px)" },
        { transform: "translateY(-110%)", opacity: 0, filter: "blur(5px)" }
      ],
      { duration: 280, easing: "cubic-bezier(.55, 0, .8, .25)" }
    );
    await rollOut.finished;
    name.textContent = revealPayload.data.name;
    const winnerRollIn = name.animate(
      [
        { transform: "translateY(110%)", opacity: 0, filter: "blur(5px)" },
        { transform: "translateY(0)", opacity: 1, filter: "blur(0)" }
      ],
      { duration: 1250, easing: "cubic-bezier(.12, .72, .22, 1)" }
    );
    await winnerRollIn.finished;
    reel.classList.remove("spinning");
    reel.style.removeProperty("--spin-blur");
    await new Promise((resolve) => window.setTimeout(resolve, 650));
    showRevealedWinner(revealPayload.data);
  } catch (error) {
    lastAnimatedWinnerId = null;
    document.querySelector("#displayDrawPrompt").textContent =
      "The result is still hidden. The display will retry the reveal.";
    throw error;
  } finally {
    spinning = false;
  }

}

async function startDraw() {
  if (!displayMode || spinning || actionInFlight) return;
  stopWinnerCelebration();
  actionInFlight = true;
  document.querySelector("#displayStart").disabled = true;
  try {
    const durationMs = configuredDurationMs;
    const payload = await api("/api/draw/start", {
      method: "POST",
      body: JSON.stringify({ duration_ms: durationMs })
    });
    activeWinner = payload.winner;
    channel?.postMessage({ type: "draw", winner: payload.winner, durationMs });
  } catch (error) {
    reportFailure("start draw", error);
  } finally {
    actionInFlight = false;
    await refresh();
  }
}

async function claimWinner(id) {
  const winnerId = id || activeWinner?.id;
  if (!winnerId) return;
  try {
    await api(`/api/winners/${winnerId}/claim`, { method: "POST", body: "{}" });
    activeWinner = null;
    channel?.postMessage({ type: "claimed" });
    showToast("Winner dikonfirmasi sebagai CLAIMED.");
    await refresh();
  } catch (error) {
    reportFailure("claim winner", error);
  }
}

function forfeitWinner(id) {
  const winnerId = id || activeWinner?.id;
  if (!winnerId) return;
  openConfirm(
    "Forfeit Winner",
    "Are you sure you want to forfeit this winner? This employee will no longer be eligible for the current drawing.",
    async () => {
      try {
        await api(`/api/winners/${winnerId}/forfeit`, { method: "POST", body: "{}" });
        activeWinner = null;
        channel?.postMessage({ type: "forfeited" });
        showToast("Winner berhasil di-forfeit.");
        await refresh();
      } catch (error) {
        reportFailure("forfeit winner", error);
      }
    }
  );
}

function resetDrawing() {
  openConfirm(
    "Reset Drawing",
    "Sesi baru akan dimulai dan semua employee kembali eligible. Audit drawing tetap tersimpan.",
    async () => {
      actionInFlight = true;
      try {
        await api("/api/draw/reset", { method: "POST", body: "{}" });
        activeWinner = null;
        channel?.postMessage({ type: "reset" });
        showToast("Drawing berhasil direset.");
      } catch (error) {
        reportFailure("reset drawing", error);
      } finally {
        actionInFlight = false;
        await refresh();
      }
    }
  );
}

document.querySelector("#confirmCancel")?.addEventListener("click", closeConfirm);
document.querySelector("#confirmAccept")?.addEventListener("click", async () => {
  const action = confirmAction;
  closeConfirm();
  if (!action) return;
  try {
    await action();
  } catch (error) {
    reportFailure("confirmation action", error);
  }
});

if (displayMode) {
  document.body.classList.add("display-mode");
  document.querySelector(".draw-admin-shell")?.remove();
  document.querySelector("#displayPage").classList.add("open");
  document.querySelector("#displayPage").setAttribute("aria-hidden", "false");
  channel?.addEventListener("message", async (event) => {
    if (event.data.type === "duration") {
      configuredDurationMs = event.data.durationMs;
      if (!spinning) {
        document.querySelector("#countdownNumber").textContent =
          String(Math.round(configuredDurationMs / 1000));
      }
    }
    if (event.data.type === "audio-settings") {
      audio.setMusicVolume(event.data.musicVolume);
      audio.setEffectsVolume(event.data.effectsVolume);
      audio.setMuted(event.data.muted);
    }
    if (event.data.type === "draw") {
      stopWinnerCelebration();
      const winnerId = event.data.winner.winner_id;
      if (lastAnimatedWinnerId === winnerId) return;
      lastAnimatedWinnerId = winnerId;
      await audio.playDraw();
      try {
        await animateDisplay(winnerId, event.data.durationMs);
      } catch (error) {
        reportFailure("reveal winner", error);
      }
    }
    if (event.data.type === "reset") {
      stopWinnerCelebration();
      lastAnimatedWinnerId = null;
      document.querySelector("#winnerReveal").hidden = true;
      document.querySelector("#displayHeading").textContent = "Who will be our next lucky winner?";
      document.querySelector("#displayEyebrow").textContent = "LUCKY DRAW";
      document.querySelector("#reelName").textContent = "READY";
    }
  });

  audio.playIntro();
  document.addEventListener("pointerdown", () => audio.playIntro(), { once: true });
  document.querySelector("#displayPage").addEventListener("pointerdown", dismissWinnerReveal);
  document.querySelector("#displayStart")?.addEventListener("click", startDraw);
  refresh();
  window.setInterval(refresh, 2000);
} else {
  const durationSelect = document.querySelector("#durationSelect");
  const durationSaveStatus = document.querySelector("#durationSaveStatus");
  durationSelect?.addEventListener("change", async () => {
    if (!durationSelect.value) return;
    const seconds = Number(durationSelect.value);
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 60) {
      durationSaveStatus.textContent = "Enter a whole number from 5 to 60 seconds.";
      durationSelect.value = String(Math.round(configuredDurationMs / 1000));
      return;
    }
    try {
      const duration = await saveDuration(seconds);
      durationSaveStatus.textContent = `Saved: ${Math.round(duration / 1000)} seconds`;
    } catch (error) {
      durationSaveStatus.textContent = error.message;
      reportFailure("save draw duration", error);
      durationSelect.value = String(Math.round(configuredDurationMs / 1000));
    }
  });

  const musicVolume = document.querySelector("#musicVolume");
  const effectsVolume = document.querySelector("#effectsVolume");
  const muteButton = document.querySelector("#displayMute");
  if (musicVolume && effectsVolume && muteButton) {
    musicVolume.value = String(Math.round(audio.intro.volume * 100));
    effectsVolume.value = String(Math.round(audio.effectsVolume * 100));
    let audioSaveQueue = Promise.resolve();
    const updateMuteButton = () => {
      muteButton.textContent = audio.muted ? "Unmute Audio" : "Mute Audio";
      muteButton.setAttribute("aria-pressed", String(audio.muted));
    };
    const publishAudioSettings = () => {
      channel?.postMessage({
        type: "audio-settings",
        musicVolume: Number(musicVolume.value) / 100,
        effectsVolume: Number(effectsVolume.value) / 100,
        muted: audio.muted
      });
    };
    const updateAudioSettings = () => {
      audio.setMusicVolume(Number(musicVolume.value) / 100);
      audio.setEffectsVolume(Number(effectsVolume.value) / 100);
      publishAudioSettings();
    };
    const persistAudioSettings = () => {
      audioSaveQueue = audioSaveQueue.then(async () => {
        try {
          const payload = await api("/api/draw/audio-settings", {
            method: "PUT",
            body: JSON.stringify({
              music_volume: Number(musicVolume.value) / 100,
              effects_volume: Number(effectsVolume.value) / 100,
              muted: audio.muted
            })
          });
          const saved = payload.data.audio_settings;
          applyAudioSettings({
            musicVolume: saved.music_volume,
            effectsVolume: saved.effects_volume,
            muted: saved.muted
          });
        } catch (error) {
          reportFailure("save display audio", error);
        }
      });
      return audioSaveQueue;
    };
    musicVolume.addEventListener("input", updateAudioSettings);
    musicVolume.addEventListener("change", persistAudioSettings);
    effectsVolume.addEventListener("input", updateAudioSettings);
    effectsVolume.addEventListener("change", persistAudioSettings);
    muteButton.addEventListener("click", () => {
      audio.toggle();
      updateMuteButton();
      publishAudioSettings();
      persistAudioSettings();
    });
    updateMuteButton();
  }

  document.querySelector("#forfeitAdmin")?.addEventListener("click", () => forfeitWinner());
  document.querySelector("#resetDrawingAdmin")?.addEventListener("click", resetDrawing);
  document.querySelector("#forfeitAllButton")?.addEventListener("click", () => {
    openConfirm("Forfeit All", "Forfeit seluruh winner pending pada sesi ini.", async () => {
      actionInFlight = true;
      try {
        const pending = winners.filter((winner) => winner.status === "PENDING");
        for (const winner of pending) {
          await api(`/api/winners/${winner.id}/forfeit`, { method: "POST", body: "{}" });
        }
        activeWinner = null;
        showToast("Semua winner pending berhasil di-forfeit.");
      } catch (error) {
        reportFailure("forfeit all", error);
      } finally {
        actionInFlight = false;
        await refresh();
      }
    });
  });
  refresh();
  window.setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, 5000);
}

window.addEventListener("unhandledrejection", (event) => {
  const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
  reportFailure("unhandled promise rejection", error);
});
window.addEventListener("error", (event) => {
  console.error("[draw] Browser error", {
    message: event.message,
    file: event.filename,
    line: event.lineno,
    column: event.colno
  });
  updateConnectionStatus(
    displayMode ? "#displayConnectionStatus" : "#drawConnectionStatus",
    "A browser error occurred. Check Developer Tools Console.",
    true
  );
});
