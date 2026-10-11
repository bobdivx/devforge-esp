import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";

const COOKIE = "dfesp_session";
const ROLES = new Set(["admin", "owner", "staff", "guest"]);
const SESSION_DAYS = 30;
const PLATFORM_ADMINS = new Set(["bobdivx@gmail.com"]);

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function clip(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, max);
}

function required(value, label, max) {
  const clean = clip(value, max);
  if ([...clean].length < 2) throw fail(400, `${label} est obligatoire.`);
  return clean;
}

function cleanEmail(value) {
  const email = String(value ?? "").trim().toLowerCase();
  const parts = email.split("@");
  const ok =
    email.length >= 6 &&
    email.length <= 120 &&
    parts.length === 2 &&
    parts.every((part) => part.length > 0) &&
    !/\s/.test(email);
  if (!ok) throw fail(400, "Adresse email invalide.");
  return email;
}

function roleForEmail(email) {
  return PLATFORM_ADMINS.has(email) ? "admin" : "owner";
}

function cleanPassword(value) {
  const password = String(value ?? "");
  if (password.length < 8) throw fail(400, "Le mot de passe doit contenir au moins 8 caractères.");
  if (password.length > 80) throw fail(400, "Mot de passe trop long.");
  return password;
}

function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 20000, 32, "sha256");
  return `pbkdf2$20000$${salt.toString("hex")}$${hash.toString("hex")}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iters = Number(parts[1]);
  if (!Number.isInteger(iters) || iters < 1000 || iters > 400000) return false;
  const salt = Buffer.from(parts[2], "hex");
  const expected = Buffer.from(parts[3], "hex");
  if (salt.length !== 16 || expected.length !== 32) return false;
  const hash = pbkdf2Sync(password, salt, iters, 32, "sha256");
  return timingSafeEqual(hash, expected);
}

function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function newToken() {
  return randomBytes(32).toString("hex");
}

function userJson(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    role: String(row.role),
    disabled: Number(row.disabled) !== 0,
    createdAt: row.created_at ? String(row.created_at) : null,
  };
}

export function readToken(cookieHeader) {
  const raw = String(cookieHeader || "");
  for (const part of raw.split(";")) {
    const piece = part.trim();
    if (!piece.startsWith(`${COOKIE}=`)) continue;
    const value = piece.slice(COOKIE.length + 1).trim();
    if (value.length >= 32 && value.length <= 128 && /^[0-9a-f]+$/i.test(value)) return value;
  }
  return "";
}

export function sessionCookie(token, maxAge) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export async function ensureIdentity(connection) {
  await connection.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);
  await seedIdentity(connection);
}

/** Le compte plateforme reste admin, même s'il a été créé en owner via l'inscription. */
async function seedIdentity(connection) {
  // Seed démo désactivé en production pour sécurité
  if (process.env.NODE_ENV === 'production' && process.env.DEMO_SEED !== '1') {
    return;
  }
  
  for (const email of PLATFORM_ADMINS) {
    await connection.execute({
      sql: "UPDATE users SET role = 'admin' WHERE email = ? AND role != 'admin'",
      args: [email],
    });
  }
}

export async function setupNeeded() {
  const connection = await database();
  const count = await connection.execute("SELECT COUNT(*) AS n FROM users");
  return Number(count.rows[0].n) === 0;
}

/** Premier compte plateforme — uniquement si la base n’a aucun utilisateur. */
export async function createFirstAdmin(input) {
  const connection = await database();
  const count = await connection.execute("SELECT COUNT(*) AS n FROM users");
  if (Number(count.rows[0].n) > 0) {
    throw fail(409, "Un administrateur existe déjà. Connectez-vous.");
  }
  const name = required(input?.name, "Le nom", 80);
  const email = cleanEmail(input?.email);
  const password = cleanPassword(input?.password);
  const userId = "usr-admin";
  const now = new Date().toISOString();
  await connection.execute({
    sql: "INSERT INTO users (id, email, name, password_hash, role, disabled, created_at) VALUES (?, ?, ?, ?, 'admin', 0, ?)",
    args: [userId, email, name, hashPassword(password), now],
  });
  const token = newToken();
  await storeSession(connection, userId, token);
  return token;
}

async function database() {
  const store = await import("./turso-store.mjs");
  await store.ensureTurso();
  return store.db();
}

async function storeSession(connection, userId, token) {
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000).toISOString();
  await connection.execute({
    sql: "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
    args: [tokenHash(token), userId, expires],
  });
}

function sessionPayload(user) {
  const role = user ? String(user.role) : "";
  return {
    user: user
      ? {
          id: String(user.id),
          name: String(user.name),
          email: String(user.email),
          role,
        }
      : null,
    demo: !user || role === "guest",
  };
}

export async function sessionForCookie(cookieHeader) {
  const connection = await database();
  const token = readToken(cookieHeader);
  if (!token) return sessionPayload(null);
  const rows = await connection.execute({
    sql: `SELECT u.id, u.name, u.email, u.role, u.disabled, s.expires_at
          FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ?`,
    args: [tokenHash(token)],
  });
  const row = rows.rows.find((item) => {
    const text = String(item.expires_at || "").replace(/(\.\d{3})\d+/, "$1");
    const time = Date.parse(text);
    return !Number.isNaN(time) && time > Date.now();
  });
  if (!row || Number(row.disabled) !== 0) return sessionPayload(null);
  return sessionPayload(row);
}

export async function requireSession(cookieHeader) {
  const session = await sessionForCookie(cookieHeader);
  if (!session.user) throw fail(401, "Connectez-vous pour continuer.");
  return session;
}

/** Lecteur authentifié (hors invité). */
export function viewerOf(session) {
  const user = session?.user;
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    demo: session.demo || user.role === "guest",
  };
}

export function isAdmin(session) {
  return session?.user?.role === "admin";
}

/** admin | owner */
export function isOwnerPlus(session) {
  const role = session?.user?.role;
  return role === "admin" || role === "owner";
}

/** admin | owner | staff */
export function isStaffPlus(session) {
  const role = session?.user?.role;
  return role === "admin" || role === "owner" || role === "staff";
}

export function requireAdmin(session) {
  if (!session?.user) throw fail(401, "Connectez-vous pour continuer.");
  if (session.user.role !== "admin") throw fail(403, "Réservé à l'administration.");
  return session;
}

export function requireOwnerPlus(session) {
  if (!session?.user) throw fail(401, "Connectez-vous pour continuer.");
  if (!isOwnerPlus(session)) throw fail(403, "Réservé aux responsables de flotte.");
  return session;
}

export function requireAuth(session) {
  if (!session?.user) throw fail(401, "Connectez-vous pour continuer.");
  if (session.user.role === "guest") throw fail(403, "Compte invité insuffisant.");
  return session;
}

export async function login(email, password) {
  const connection = await database();
  const clean = cleanEmail(email);
  const secret = cleanPassword(password);
  if (process.env.NODE_ENV === "production" && clean === "admin@devforge.local") {
    throw fail(403, "Accès refusé.");
  }
  const rows = await connection.execute({
    sql: "SELECT id, password_hash, disabled FROM users WHERE email = ?",
    args: [clean],
  });
  const row = rows.rows[0];
  if (!row || Number(row.disabled) !== 0 || !verifyPassword(secret, String(row.password_hash))) {
    throw fail(401, Number(row?.disabled) ? "Ce compte est désactivé." : "Email ou mot de passe incorrect.");
  }
  const token = newToken();
  await storeSession(connection, String(row.id), token);
  return token;
}

export async function logout(cookieHeader) {
  const token = readToken(cookieHeader);
  if (!token) return;
  const connection = await database();
  await connection.execute({ sql: "DELETE FROM sessions WHERE token_hash = ?", args: [tokenHash(token)] });
}

export async function signup(input) {
  if (await setupNeeded()) {
    throw fail(400, "Créez d’abord le compte administrateur sur /demarrage.");
  }
  const connection = await database();
  const name = required(input?.name, "Le nom", 80);
  const email = cleanEmail(input?.email);
  const password = cleanPassword(input?.password);
  const existing = await connection.execute({ sql: "SELECT COUNT(*) AS n FROM users WHERE email = ?", args: [email] });
  if (Number(existing.rows[0].n) > 0) throw fail(400, "Un compte existe déjà avec cet email.");
  const userId = `usr-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  const role = roleForEmail(email);
  try {
    await connection.execute({
      sql: "INSERT INTO users (id, email, name, password_hash, role, disabled, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
      args: [userId, email, name, hashPassword(password), role, now],
    });
  } catch (error) {
    if (String(error?.message || "").toLowerCase().includes("unique")) {
      throw fail(400, "Un compte existe déjà avec cet email.");
    }
    throw error;
  }
  const token = newToken();
  await storeSession(connection, userId, token);
  return token;
}

export async function listUsers() {
  const connection = await database();
  const rows = await connection.execute(
    "SELECT id, email, name, role, disabled, created_at FROM users ORDER BY created_at DESC",
  );
  return rows.rows.map((row) => userJson(row));
}

export async function createUser(input) {
  const connection = await database();
  const name = required(input?.name, "Le nom", 80);
  const email = cleanEmail(input?.email);
  const password = cleanPassword(input?.password);
  const role = PLATFORM_ADMINS.has(email) ? "admin" : String(input?.role || "staff");
  if (!ROLES.has(role)) throw fail(400, "Rôle inconnu.");
  const userId = `usr-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  try {
    await connection.execute({
      sql: "INSERT INTO users (id, email, name, password_hash, role, disabled, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
      args: [userId, email, name, hashPassword(password), role, now],
    });
  } catch (error) {
    if (String(error?.message || "").toLowerCase().includes("unique")) {
      throw fail(400, "Un compte existe déjà avec cet email.");
    }
    throw error;
  }
  return { ok: true, id: userId };
}

export async function updateUser(id, patch, actorId = "") {
  const connection = await database();
  const userId = String(id || "");
  if (!userId) throw fail(400, "Identifiant manquant.");
  const known = await connection.execute({
    sql: "SELECT id, role, email FROM users WHERE id = ?",
    args: [userId],
  });
  if (!known.rows[0]) throw fail(404, "Compte introuvable.");
  const email = String(known.rows[0].email || "");

  if (patch?.role != null) {
    const role = String(patch.role);
    if (!ROLES.has(role)) throw fail(400, "Rôle inconnu.");
    if (PLATFORM_ADMINS.has(email) && role !== "admin") {
      throw fail(400, "Le compte plateforme reste administrateur.");
    }
    if (actorId && actorId === userId && role !== "admin") {
      throw fail(400, "Vous ne pouvez pas retirer votre propre accès admin.");
    }
    await connection.execute({ sql: "UPDATE users SET role = ? WHERE id = ?", args: [role, userId] });
  }

  if (patch?.name != null) {
    const name = required(patch.name, "Le nom", 80);
    await connection.execute({ sql: "UPDATE users SET name = ? WHERE id = ?", args: [name, userId] });
  }

  if (patch?.password != null && String(patch.password).length > 0) {
    const password = cleanPassword(patch.password);
    await connection.execute({
      sql: "UPDATE users SET password_hash = ? WHERE id = ?",
      args: [hashPassword(password), userId],
    });
  }

  if (patch?.disabled != null) {
    if (actorId && actorId === userId && patch.disabled) {
      throw fail(400, "Vous ne pouvez pas désactiver votre propre compte.");
    }
    if (patch.disabled && role === "admin") {
      const { rows } = await connection.execute({
        sql: "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND disabled = 0",
        args: [],
      });
      const activeAdmins = rows[0]?.cnt ?? 0;
      if (activeAdmins <= 1) {
        throw fail(400, "Impossible de désactiver le dernier admin actif.");
      }
    }
    await connection.execute({
      sql: "UPDATE users SET disabled = ? WHERE id = ?",
      args: [patch.disabled ? 1 : 0, userId],
    });
    if (patch.disabled) {
      await connection.execute({ sql: "DELETE FROM sessions WHERE user_id = ?", args: [userId] });
    }
  }

  return { ok: true };
}
