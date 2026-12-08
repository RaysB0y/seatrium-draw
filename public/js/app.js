import { AudioManager } from "./audio.js";
import { adminFetch, logoutAdmin } from "./admin-auth.js?v=20261209-0003";

const audio = new AudioManager();
let participants = [];
let winners = [];
let confirmAction = null;
let refreshInFlight = false;
let lastErrorToastAt = 0;

async function api(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  try {
    const response = await adminFetch(url, {
      ...options,
      cache: "no-store",
      headers: {"Content-Type":"application/json", ...(options.headers || {})}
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

function escapeHtml(value) {
  const element = document.createElement("span");
  element.textContent = String(value ?? "");
  return element.innerHTML;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 3000);
}

function reportFailure(operation, error) {
  const detail = {
    message: error.message,
    method: error.requestMethod,
    path: error.requestPath,
    status: error.status,
    requestId: error.requestId
  };
  console.error(`[dashboard] ${operation} failed`, detail);
  const requestId = error.requestId ? ` (request ID: ${error.requestId})` : "";
  const statusText = error.status ? `HTTP ${error.status}` : "network/server";
  const status = document.querySelector("#dashboardConnectionStatus");
  status.textContent = `Sync failed (${statusText}). Last successful data is retained.${requestId}`;
  status.classList.add("error");
  if (Date.now() - lastErrorToastAt > 4000) {
    showToast(`${error.message}${requestId}`);
    lastErrorToastAt = Date.now();
  }
}

function confirmDialog(title, message, action) {
  confirmAction = action;
  document.querySelector("#confirmTitle").textContent = title;
  document.querySelector("#confirmMessage").textContent = message;
  const modal = document.querySelector("#confirmModal");
  modal.classList.add("open");
  modal.setAttribute("aria-hidden","false");
}

function closeConfirm() {
  confirmAction = null;
  const modal = document.querySelector("#confirmModal");
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden","true");
}

async function refresh() {
  if (refreshInFlight || document.visibilityState === "hidden") return;
  refreshInFlight = true;
  try {
    const [participantPayload, drawingPayload] = await Promise.all([
      api("/api/participants/list"),
      api("/api/draw/status")
    ]);
    participants = participantPayload.data.participants;
    winners = drawingPayload.data.winners;
    const stats = drawingPayload.data.statistics;
    document.querySelector("#totalCount").textContent = stats.totalEmployees;
    document.querySelector("#eligibleCount").textContent = stats.eligibleEmployees;
    document.querySelector("#winnerCount").textContent = stats.totalWinners;
    document.querySelector("#claimedCount").textContent = stats.claimedWinners;
    document.querySelector("#forfeitedCount").textContent = stats.forfeitedWinners;
    renderDepartments();
    renderParticipants();
    renderWinners();
    const status = document.querySelector("#dashboardConnectionStatus");
    status.textContent = `Synchronized at ${new Date().toLocaleTimeString()}.`;
    status.classList.remove("error");
  } catch (error) {
    reportFailure("refresh", error);
  } finally {
    refreshInFlight = false;
  }
}

function renderDepartments() {
  const select = document.querySelector("#departmentFilter");
  const current = select.value;
  const departments = [...new Set(participants.map((item) => item.department).filter(Boolean))].sort();
  select.innerHTML = `<option value="">All Departments</option>${departments.map((item) =>
    `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("")}`;
  select.value = current;
}

function renderParticipants() {
  const search = document.querySelector("#participantSearch").value.trim().toLowerCase();
  const department = document.querySelector("#departmentFilter").value;
  const filtered = participants.filter((item) =>
    (!search || item.name.toLowerCase().includes(search) || item.badge_id.toLowerCase().includes(search)) &&
    (!department || item.department === department)
  );
  const container = document.querySelector("#participantList");
  if (filtered.length === 0) {
    container.innerHTML = `<div class="bulk-panel">No employees found.</div>`;
    return;
  }
  container.innerHTML = filtered.map((item) => `
    <article class="employee-item">
      <div class="employee-avatar">${escapeHtml(item.name.slice(0,2).toUpperCase())}</div>
      <div>
        <strong>${escapeHtml(item.name)}</strong>
        <small>${escapeHtml(item.badge_id)} · ${escapeHtml(item.department || "-")}</small>
      </div>
      <div class="employee-actions">
        <button type="button" data-edit="${item.id}" title="Edit">Edit</button>
        <button type="button" data-delete="${item.id}" title="Delete">×</button>
      </div>
    </article>
  `).join("");

  container.querySelectorAll("[data-edit]").forEach((button) =>
    button.addEventListener("click", () => editParticipant(Number(button.dataset.edit))));
  container.querySelectorAll("[data-delete]").forEach((button) =>
    button.addEventListener("click", () => deleteParticipant(Number(button.dataset.delete))));
}

function editParticipant(id) {
  const item = participants.find((participant) => participant.id === id);
  if (!item) return;
  document.querySelector("#employeeForm").classList.remove("hidden");
  document.querySelector("#editId").value = item.id;
  document.querySelector("#badgeInput").value = item.badge_id;
  document.querySelector("#nameInput").value = item.name;
  document.querySelector("#departmentInput").value = item.department || "";
  document.querySelector("#pointsInput").value = item.total_points;
  document.querySelector("#phoneInput").value = item.whatsapp_number || "";
}

async function saveEmployee() {
  const id = document.querySelector("#editId").value;
  const body = {
    badge_id: document.querySelector("#badgeInput").value,
    name: document.querySelector("#nameInput").value,
    department: document.querySelector("#departmentInput").value,
    total_points: Number(document.querySelector("#pointsInput").value || 30),
    whatsapp_number: document.querySelector("#phoneInput").value
  };
  try {
    if (id) await api(`/api/participants/${id}`, {method:"PUT",body:JSON.stringify(body)});
    else await api("/api/participants",{method:"POST",body:JSON.stringify({participants:[body]})});
    clearEmployeeForm();
    showToast("Employee berhasil disimpan.");
    await refresh();
  } catch (error) {
    reportFailure("save employee", error);
  }
}

function clearEmployeeForm() {
  document.querySelector("#employeeForm").classList.add("hidden");
  ["#editId","#badgeInput","#nameInput","#departmentInput","#phoneInput"].forEach((selector) =>
    document.querySelector(selector).value = "");
  document.querySelector("#pointsInput").value = "30";
}

async function deleteParticipant(id) {
  confirmDialog("Hapus Employee", "Employee dan riwayat drawing terkait akan dihapus.", async () => {
    try {
      await api(`/api/participants/${id}`, {method:"DELETE"});
      showToast("Employee berhasil dihapus.");
      await refresh();
    } catch (error) {
      reportFailure("delete employee", error);
    }
  });
}

async function bulkImport() {
  const lines = document.querySelector("#bulkInput").value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const records = lines.map((line) => {
    const [badge_id, name, department="", whatsapp_number=""] = line.split("|").map((value) => value.trim());
    return {badge_id,name,department,total_points:30,whatsapp_number};
  });
  if (!records.length || records.some((item) => !item.badge_id || !item.name)) {
    showToast("Format bulk import tidak valid.");
    return;
  }
  try {
    await api("/api/participants",{method:"POST",body:JSON.stringify({participants:records})});
    document.querySelector("#bulkInput").value = "";
    showToast(`${records.length} employee diproses.`);
    await refresh();
  } catch (error) {
    reportFailure("bulk import", error);
  }
}

function renderWinners() {
  const filter = document.querySelector("#statusFilter").value;
  const filtered = winners.filter((item) => filter === "ALL" || item.status === filter);
  const table = document.querySelector("#winnerTable");
  if (filtered.length === 0) {
    table.innerHTML = `<tr><td colspan="5">Belum ada riwayat winner.</td></tr>`;
    return;
  }
  table.innerHTML = filtered.map((item) => {
    const date = new Date(item.won_at);
    const dateText = Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("id-ID");
    const hidden = item.status === "PENDING";
    return `<tr>
      <td>#${item.id}</td>
      <td><strong>${hidden ? "Winner shown on display only" : escapeHtml(item.name)}</strong><br><small>${hidden ? "Pending claim or forfeit" : escapeHtml(item.badge_id)}</small></td>
      <td>${hidden ? "-" : escapeHtml(item.department || "-")}</td>
      <td>${dateText}</td>
      <td><span class="status status-${item.status.toLowerCase()}">${item.status}</span></td>
    </tr>`;
  }).join("");
}

function bindTabs() {
  document.querySelectorAll(".tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item===tab));
      document.querySelectorAll(".tab-panel").forEach((panel) => panel.classList.remove("active"));
      document.querySelector(tab.dataset.tab === "history" ? "#historyTab" : "#employeesTab").classList.add("active");
    })
  );
}

document.querySelector("#participantSearch").addEventListener("input", renderParticipants);
document.querySelector("#departmentFilter").addEventListener("change", renderParticipants);
document.querySelector("#statusFilter").addEventListener("change", renderWinners);
document.querySelector("#openAddButton").addEventListener("click", () => {
  clearEmployeeForm();
  document.querySelector("#employeeForm").classList.remove("hidden");
});
document.querySelector("#saveEmployeeButton").addEventListener("click", saveEmployee);
document.querySelector("#cancelEmployeeButton").addEventListener("click", clearEmployeeForm);
document.querySelector("#bulkImportButton").addEventListener("click", bulkImport);
document.querySelector("#resetDrawingButton").addEventListener("click", () =>
  confirmDialog("Reset Drawing","Sesi baru akan dimulai dan semua employee kembali eligible. Audit drawing tetap tersimpan.", async () => {
    try {
      await api("/api/draw/reset",{method:"POST",body:"{}"});
      showToast("Drawing berhasil direset.");
      await refresh();
    } catch (error) {
      reportFailure("reset drawing", error);
    }
  })
);
document.querySelector("#confirmCancel").addEventListener("click", closeConfirm);
document.querySelector("#confirmAccept").addEventListener("click", async () => {
  const action = confirmAction;
  closeConfirm();
  if (action) {
    try {
      await action();
    } catch (error) {
      reportFailure("confirm action", error);
    }
  }
});
document.querySelector("#muteButton").addEventListener("click", (event) => {
  audio.toggle();
  event.currentTarget.textContent = audio.muted ? "🔇" : "🔊";
});

document.querySelector("#logoutButton")?.addEventListener("click", logoutAdmin);
bindTabs();
refresh();
window.setInterval(() => {
  if (document.visibilityState === "visible") refresh();
}, 5000);
window.addEventListener("unhandledrejection", (event) => {
  const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
  reportFailure("unhandled promise rejection", error);
});
window.addEventListener("error", (event) => {
  console.error("[dashboard] Browser error", {
    message: event.message,
    file: event.filename,
    line: event.lineno,
    column: event.colno
  });
  const status = document.querySelector("#dashboardConnectionStatus");
  status.textContent = "A browser error occurred. Check Developer Tools Console.";
  status.classList.add("error");
});
