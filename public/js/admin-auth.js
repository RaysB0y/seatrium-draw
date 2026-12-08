let authorization = null;
let loginPromise = null;

export async function logoutAdmin() {
  authorization = null;
  let loginError = "";
  while (true) {
    let credentials;
    try {
      credentials = await requestCredentials(loginError);
    } catch {
      return;
    }

    try {
      const response = await fetch("/api/participants/list", {
        headers: { Authorization: credentials }
      });
      if (response.ok) {
        authorization = credentials;
        return;
      }
      loginError = response.status === 401
        ? "Login gagal. Periksa username dan password admin."
        : "Tidak dapat memverifikasi login. Coba lagi.";
    } catch {
      loginError = "Server tidak dapat dihubungi. Coba login kembali.";
    }
  }
}

function encodeCredentials(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function requestHeaders(options) {
  const headers = new Headers(options.headers || {});
  headers.set("Content-Type", "application/json");
  if (authorization) headers.set("Authorization", authorization);
  if (!["GET", "HEAD"].includes((options.method || "GET").toUpperCase())) {
    headers.set("X-Requested-With", "GlobalComplianceAdmin");
  }
  return headers;
}

function requestCredentials(initialError = "") {
  if (loginPromise) return loginPromise;

  const dialog = document.querySelector("#adminLogin");
  const form = document.querySelector("#adminLoginForm");
  const error = document.querySelector("#adminLoginError");
  const usernameInput = document.querySelector("#adminUsername");
  const passwordInput = document.querySelector("#adminPassword");

  if (!dialog || !form || !usernameInput || !passwordInput) {
    return Promise.reject(new Error("Form login admin tidak tersedia."));
  }

  loginPromise = new Promise((resolve, reject) => {
    function finish(callback, value) {
      dialog.classList.remove("open");
      dialog.setAttribute("aria-hidden", "true");
      form.removeEventListener("submit", submit);
      document.querySelector("#adminLoginCancel").removeEventListener("click", cancel);
      loginPromise = null;
      callback(value);
    }

    function cancel() {
      finish(reject, new Error("Login admin dibatalkan."));
    }

    function submit(event) {
      event.preventDefault();
      const username = usernameInput.value.trim();
      const password = passwordInput.value;
      if (!username || !password) {
        error.textContent = "Username dan password wajib diisi.";
        return;
      }
      finish(resolve, encodeCredentials(username, password));
    }

    error.textContent = initialError;
    passwordInput.value = "";
    dialog.classList.add("open");
    dialog.setAttribute("aria-hidden", "false");
    document.querySelector("#adminLoginCancel").addEventListener("click", cancel);
    form.addEventListener("submit", submit);
    usernameInput.focus();
  });

  return loginPromise;
}

export async function adminFetch(url, options = {}) {
  let response = await fetch(url, { ...options, headers: requestHeaders(options) });
  if (response.status === 401) {
    authorization = await requestCredentials();
    response = await fetch(url, { ...options, headers: requestHeaders(options) });
    if (response.status === 401) {
      authorization = null;
      const error = new Error("Login gagal. Periksa username dan password admin.");
      error.status = response.status;
      error.requestId = response.headers.get("x-request-id");
      throw error;
    }
  }
  return response;
}
