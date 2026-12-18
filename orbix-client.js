// =========================================================================
// Cliente Orbix -> Cloudflare Workers + D1 (sem cartão, grátis pra sempre)
// Depois de rodar `wrangler deploy` na pasta backend/, cole sua URL abaixo:
// =========================================================================
export const ORBIX_API_URL = "https://orbix-api.jamillebrito2004.workers.dev";

const TOKEN_KEY = "orbix_auth_token";
const USER_KEY = "orbix_auth_user";

function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

function setSession(token, user) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.removeItem(USER_KEY);
}

const authListeners = new Set();

function notifyAuthListeners(user) {
  for (const cb of authListeners) {
    try {
      cb(user);
    } catch (e) {
      console.error("orbix auth listener error:", e);
    }
  }
}

async function apiRequest(path, { method = "GET", body, auth = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${ORBIX_API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
    err.code = data?.code || "orbix/request-failed";
    throw err;
  }
  return data;
}

// =========================================================================
// Compatibilidade Firebase App / Auth
// =========================================================================
export function initializeApp(config) {
  return { config };
}

export function getAuth() {
  return {
    get currentUser() {
      return getStoredUser();
    },
  };
}

export function onAuthStateChanged(_auth, callback) {
  authListeners.add(callback);
  const stored = getStoredUser();
  const token = getToken();

  if (token && stored) {
    apiRequest("/auth/me")
      .then((res) => {
        setSession(token, res.user);
        callback(res.user);
      })
      .catch(() => {
        setSession(null, null);
        callback(null);
      });
  } else {
    setTimeout(() => callback(null), 0);
  }

  return () => authListeners.delete(callback);
}

export async function createUserWithEmailAndPassword(_auth, email, password) {
  const res = await apiRequest("/auth/register", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  setSession(res.token, res.user);
  notifyAuthListeners(res.user);
  return { user: res.user };
}

export async function signInWithEmailAndPassword(_auth, email, password) {
  const res = await apiRequest("/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  setSession(res.token, res.user);
  notifyAuthListeners(res.user);
  return { user: res.user };
}

export async function signOut() {
  setSession(null, null);
  notifyAuthListeners(null);
}

export const EmailAuthProvider = {
  credential(email, password) {
    return { email, password };
  },
};

export async function reauthenticateWithCredential(_user, credential) {
  await apiRequest("/auth/verify-password", {
    method: "POST",
    body: { password: credential?.password || "" },
  });
  return true;
}

let lastVerifiedPassword = "";
export async function updatePassword(_user, newPassword) {
  const inputOld = document.getElementById("settings-old-pass");
  const currentPassword = inputOld?.value || lastVerifiedPassword;
  await apiRequest("/auth/password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
  lastVerifiedPassword = "";
}

export async function verifyBeforeUpdateEmail() {
  throw Object.assign(new Error("Troca de e-mail por link não disponível no modo gratuito sem servidor de e-mail."), {
    code: "auth/operation-not-supported",
  });
}

export async function sendPasswordResetEmail() {
  throw Object.assign(new Error("Envio automático de e-mail não configurado no modo gratuito D1."), {
    code: "auth/operation-not-supported",
  });
}

export async function sendEmailVerification() {
  // No modo gratuito sem SMTP, contas já entram ativas
  return true;
}

export async function deleteUser() {
  await apiRequest("/auth/delete", { method: "DELETE" });
  setSession(null, null);
  notifyAuthListeners(null);
}

// =========================================================================
// Compatibilidade Firestore -> Cloudflare D1
// =========================================================================
export function getFirestore() {
  return { kind: "orbix-d1" };
}

export function collection(_db, name) {
  return { kind: "collection", name };
}

export function doc(_db, col, id) {
  return { kind: "doc", collection: col, id };
}

export function where(field, op, value) {
  return { field, op, value };
}

export function query(colRef, ...filters) {
  return { kind: "query", name: colRef.name, filters };
}

function makeDocSnap(id, data) {
  return {
    id,
    exists: () => data !== null && data !== undefined,
    data: () => data,
  };
}

function makeQuerySnap(docs) {
  const mapped = (docs || []).map((d) => makeDocSnap(d.id, d.data));
  return {
    docs: mapped,
    empty: mapped.length === 0,
    size: mapped.length,
    forEach: (fn) => mapped.forEach(fn),
  };
}

export async function getDoc(docRef) {
  const res = await apiRequest(`/db/doc/${docRef.collection}/${encodeURIComponent(docRef.id)}`);
  return makeDocSnap(docRef.id, res.exists ? res.data : null);
}

export async function getDocs(target) {
  const colName = target.name;
  const filters = target.filters || [];

  // Antes do login, usa o endpoint público mínimo /auth/lookup para usuários
  if (!getToken() && colName === "usuarios" && filters.length > 0) {
    const f = filters[0];
    if (f.field === "username" || f.field === "email") {
      const qs = new URLSearchParams({ [f.field]: String(f.value || "") }).toString();
      const res = await apiRequest(`/auth/lookup?${qs}`, { auth: false });
      if (!res.exists) return makeQuerySnap([]);
      return makeQuerySnap([{ id: "lookup", data: { email: res.email || "" } }]);
    }
  }

  const res = await apiRequest("/db/query", {
    method: "POST",
    body: { collection: colName, filters },
  });
  return makeQuerySnap(res.docs);
}

export async function setDoc(docRef, data) {
  await apiRequest(`/db/doc/${docRef.collection}/${encodeURIComponent(docRef.id)}`, {
    method: "PUT",
    body: data,
  });
}

export async function addDoc(colRef, data) {
  const res = await apiRequest(`/db/add/${colRef.name}`, {
    method: "POST",
    body: data,
  });
  return { id: res.id };
}

export async function updateDoc(docRef, patch) {
  await apiRequest(`/db/doc/${docRef.collection}/${encodeURIComponent(docRef.id)}`, {
    method: "PATCH",
    body: patch,
  });
}

export async function deleteDoc(docRef) {
  await apiRequest(`/db/doc/${docRef.collection}/${encodeURIComponent(docRef.id)}`, {
    method: "DELETE",
  });
}

// Polling leve em vez de WebSocket contínuo para caber folgado no plano grátis
export function onSnapshot(target, callback, errorCallback) {
  let stopped = false;
  let lastSerialized = null;
  const intervalMs = target.name === "mensagens" ? 4000 : 8000;

  async function poll() {
    if (stopped || document.hidden) return;
    if (!getToken()) return;
    try {
      if (target.kind === "doc") {
        const snap = await getDoc(target);
        const serialized = JSON.stringify(snap.data());
        if (serialized !== lastSerialized) {
          lastSerialized = serialized;
          callback(snap);
        }
      } else {
        const snap = await getDocs(target);
        const serialized = JSON.stringify(snap.docs.map((d) => [d.id, d.data()]));
        if (serialized !== lastSerialized) {
          lastSerialized = serialized;
          callback(snap);
        }
      }
    } catch (err) {
      if (errorCallback) errorCallback(err);
    }
  }

  poll();
  const timer = setInterval(poll, intervalMs);
  const visHandler = () => {
    if (!document.hidden) poll();
  };
  document.addEventListener("visibilitychange", visHandler);

  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", visHandler);
  };
}
