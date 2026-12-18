const enc = new TextEncoder();
const dec = new TextDecoder();
const ALLOWED_COLLECTIONS = new Set(["usuarios", "posts", "mensagens"]);
const MAX_DOC_BYTES = 600_000;

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = env.ALLOWED_ORIGIN || "https://sitomagus.github.io";
  const allowOrigin =
    origin === allowed || origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")
      ? origin
      : allowed;
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    Vary: "Origin",
  };
}

function json(data, status, req, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(req, env) },
  });
}

function toBase64Url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hashPassword(password, saltHex) {
  const salt = saltHex
    ? Uint8Array.from(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  const sHex = [...salt].map((b) => b.toString(16).padStart(2, "0")).join("");
  const hHex = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${sHex}:${hHex}`;
}

async function verifyPassword(password, stored) {
  const [saltHex] = String(stored).split(":");
  if (!saltHex) return false;
  return (await hashPassword(password, saltHex)) === stored;
}

async function signToken(payload, secret) {
  const body = toBase64Url(enc.encode(JSON.stringify({ ...payload, exp: Date.now() + 14 * 86400_000 })));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

async function authUser(req, env) {
  const header = req.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ")) return null;
  const parts = header.slice(7).split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  try {
    const key = await crypto.subtle.importKey("raw", enc.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, [
      "verify",
    ]);
    const ok = await crypto.subtle.verify("HMAC", key, fromBase64Url(sig), enc.encode(body));
    if (!ok) return null;
    const data = JSON.parse(dec.decode(fromBase64Url(body)));
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function matchesFilters(docData, filters) {
  if (!Array.isArray(filters) || filters.length === 0) return true;
  for (const f of filters) {
    const val = docData?.[f.field];
    if (f.op === "==" && val !== f.value) return false;
    if (f.op === "!=" && val === f.value) return false;
  }
  return true;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    }

    const url = new URL(req.url);
    const path = url.pathname;

    try {
      if (path === "/" && req.method === "GET") {
        return json({ ok: true, service: "orbix-api" }, 200, req, env);
      }

      // Consulta pública mínima para tela de login/cadastro (username/email)
      if (path === "/auth/lookup" && req.method === "GET") {
        const username = url.searchParams.get("username");
        const email = url.searchParams.get("email");
        const { results } = await env.DB.prepare("SELECT id, data FROM docs WHERE collection = 'usuarios'").all();
        for (const row of results || []) {
          const data = JSON.parse(row.data);
          if (username && String(data.username || "").toLowerCase() === username.trim().toLowerCase()) {
            return json({ exists: true, email: data.email || null }, 200, req, env);
          }
          if (email && String(data.email || "").toLowerCase() === email.trim().toLowerCase()) {
            return json({ exists: true }, 200, req, env);
          }
        }
        return json({ exists: false }, 200, req, env);
      }

      // Cadastro
      if (path === "/auth/register" && req.method === "POST") {
        const { email, password } = await req.json();
        const normEmail = String(email || "").trim().toLowerCase();
        if (!normEmail || !normEmail.includes("@")) {
          return json({ code: "auth/invalid-email", message: "E-mail inválido." }, 400, req, env);
        }
        if (!password || String(password).length < 6) {
          return json({ code: "auth/weak-password", message: "A senha precisa ter pelo menos 6 caracteres." }, 400, req, env);
        }
        const existing = await env.DB.prepare("SELECT uid FROM auth_users WHERE email = ?").bind(normEmail).first();
        if (existing) {
          return json({ code: "auth/email-already-in-use", message: "Já existe uma conta com este e-mail." }, 409, req, env);
        }
        const uid = crypto.randomUUID();
        const passwordHash = await hashPassword(String(password));
        await env.DB.prepare("INSERT INTO auth_users (uid, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
          .bind(uid, normEmail, passwordHash, Date.now())
          .run();
        const token = await signToken({ uid, email: normEmail }, env.JWT_SECRET);
        return json({ token, user: { uid, email: normEmail } }, 201, req, env);
      }

      // Login
      if (path === "/auth/login" && req.method === "POST") {
        const { email, password } = await req.json();
        const normEmail = String(email || "").trim().toLowerCase();
        const row = await env.DB.prepare("SELECT uid, email, password_hash FROM auth_users WHERE email = ?")
          .bind(normEmail)
          .first();
        if (!row || !(await verifyPassword(String(password || ""), row.password_hash))) {
          return json({ code: "auth/invalid-credential", message: "E-mail ou senha incorretos." }, 401, req, env);
        }
        const token = await signToken({ uid: row.uid, email: row.email }, env.JWT_SECRET);
        return json({ token, user: { uid: row.uid, email: row.email } }, 200, req, env);
      }

      // Rotas autenticadas
      const sess = await authUser(req, env);
      if (!sess) {
        return json({ code: "auth/unauthenticated", message: "Faça login novamente." }, 401, req, env);
      }

      if (path === "/auth/me" && req.method === "GET") {
        return json({ user: { uid: sess.uid, email: sess.email } }, 200, req, env);
      }

      if (path === "/auth/verify-password" && req.method === "POST") {
        const { password } = await req.json();
        const row = await env.DB.prepare("SELECT password_hash FROM auth_users WHERE uid = ?").bind(sess.uid).first();
        if (!row || !(await verifyPassword(String(password || ""), row.password_hash))) {
          return json({ code: "auth/wrong-password", message: "Senha incorreta." }, 401, req, env);
        }
        return json({ ok: true }, 200, req, env);
      }

      if (path === "/auth/password" && req.method === "POST") {
        const { currentPassword, newPassword } = await req.json();
        if (!newPassword || String(newPassword).length < 6) {
          return json({ code: "auth/weak-password", message: "A nova senha precisa ter pelo menos 6 caracteres." }, 400, req, env);
        }
        const row = await env.DB.prepare("SELECT password_hash FROM auth_users WHERE uid = ?").bind(sess.uid).first();
        if (!row || !(await verifyPassword(String(currentPassword || ""), row.password_hash))) {
          return json({ code: "auth/wrong-password", message: "Senha atual incorreta." }, 401, req, env);
        }
        const newHash = await hashPassword(String(newPassword));
        await env.DB.prepare("UPDATE auth_users SET password_hash = ? WHERE uid = ?").bind(newHash, sess.uid).run();
        return json({ ok: true }, 200, req, env);
      }

      if (path === "/auth/delete" && req.method === "DELETE") {
        await env.DB.prepare("DELETE FROM auth_users WHERE uid = ?").bind(sess.uid).run();
        await env.DB.prepare("DELETE FROM docs WHERE collection = 'usuarios' AND id = ?").bind(sess.uid).run();
        return json({ ok: true }, 200, req, env);
      }

      // Consulta de coleção (/db/query)
      if (path === "/db/query" && req.method === "POST") {
        const { collection, filters } = await req.json();
        if (!ALLOWED_COLLECTIONS.has(collection)) {
          return json({ error: "Coleção inválida." }, 400, req, env);
        }
        const { results } = await env.DB.prepare("SELECT id, data FROM docs WHERE collection = ? ORDER BY updated_at DESC")
          .bind(collection)
          .all();
        const docs = [];
        for (const row of results || []) {
          const data = JSON.parse(row.data);
          if (matchesFilters(data, filters)) {
            docs.push({ id: row.id, data });
          }
        }
        return json({ docs }, 200, req, env);
      }

      // Criar documento com ID gerado (/db/add/:collection)
      const addMatch = path.match(/^\/db\/add\/([a-z]+)$/);
      if (addMatch && req.method === "POST") {
        const collection = addMatch[1];
        if (!ALLOWED_COLLECTIONS.has(collection)) {
          return json({ error: "Coleção inválida." }, 400, req, env);
        }
        const payload = await req.json();
        const raw = JSON.stringify(payload || {});
        if (raw.length > MAX_DOC_BYTES) {
          return json({ error: "Documento grande demais (reduza o tamanho da imagem)." }, 413, req, env);
        }
        const id = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?)")
          .bind(collection, id, raw, Date.now())
          .run();
        return json({ id }, 201, req, env);
      }

      // Ler / gravar / atualizar / apagar documento (/db/doc/:collection/:id)
      const docMatch = path.match(/^\/db\/doc\/([a-z]+)\/([^/]+)$/);
      if (docMatch) {
        const collection = docMatch[1];
        const id = decodeURIComponent(docMatch[2]);
        if (!ALLOWED_COLLECTIONS.has(collection)) {
          return json({ error: "Coleção inválida." }, 400, req, env);
        }

        if (req.method === "GET") {
          const row = await env.DB.prepare("SELECT data FROM docs WHERE collection = ? AND id = ?")
            .bind(collection, id)
            .first();
          if (!row) return json({ exists: false, id, data: null }, 200, req, env);
          return json({ exists: true, id, data: JSON.parse(row.data) }, 200, req, env);
        }

        if (req.method === "PUT") {
          const payload = await req.json();
          const raw = JSON.stringify(payload || {});
          if (raw.length > MAX_DOC_BYTES) {
            return json({ error: "Documento grande demais (reduza o tamanho da imagem)." }, 413, req, env);
          }
          await env.DB.prepare(
            "INSERT INTO docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
          )
            .bind(collection, id, raw, Date.now())
            .run();
          return json({ ok: true, id }, 200, req, env);
        }

        if (req.method === "PATCH") {
          const patch = await req.json();
          const existing = await env.DB.prepare("SELECT data FROM docs WHERE collection = ? AND id = ?")
            .bind(collection, id)
            .first();
          if (!existing) {
            return json({ error: "Documento não encontrado." }, 404, req, env);
          }
          const merged = { ...JSON.parse(existing.data), ...(patch || {}) };
          const raw = JSON.stringify(merged);
          if (raw.length > MAX_DOC_BYTES) {
            return json({ error: "Documento grande demais (reduza o tamanho da imagem)." }, 413, req, env);
          }
          await env.DB.prepare("UPDATE docs SET data = ?, updated_at = ? WHERE collection = ? AND id = ?")
            .bind(raw, Date.now(), collection, id)
            .run();
          return json({ ok: true, id }, 200, req, env);
        }

        if (req.method === "DELETE") {
          await env.DB.prepare("DELETE FROM docs WHERE collection = ? AND id = ?").bind(collection, id).run();
          return json({ ok: true }, 200, req, env);
        }
      }

      return json({ error: "Rota não encontrada." }, 404, req, env);
    } catch (err) {
      return json({ error: "Erro interno no servidor." }, 500, req, env);
    }
  },
};
