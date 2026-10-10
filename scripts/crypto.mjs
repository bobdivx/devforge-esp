/**
 * Chiffrement AES-256-GCM pour secrets (mots de passe Wi-Fi)
 * Variable d'environnement : DFESP_ENCRYPTION_KEY (hex 64 caractères = 32 bytes)
 */

import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

let encryptionKey = null;

function getEncryptionKey() {
  if (encryptionKey) return encryptionKey;
  
  const keyHex = process.env.DFESP_ENCRYPTION_KEY;
  if (!keyHex) {
    console.warn("⚠️  DFESP_ENCRYPTION_KEY absente : chiffrement désactivé (développement uniquement)");
    return null;
  }
  
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error("DFESP_ENCRYPTION_KEY doit être 64 caractères hexadécimaux (32 bytes)");
  }
  
  encryptionKey = Buffer.from(keyHex, "hex");
  return encryptionKey;
}

/**
 * Chiffre un texte clair avec AES-256-GCM
 * @param {string} plaintext - Texte à chiffrer
 * @returns {string} Format: iv:authTag:ciphertext (base64)
 */
export function encrypt(plaintext) {
  if (!plaintext) return "";
  
  const key = getEncryptionKey();
  if (!key) {
    // Développement sans clé : stocke en clair avec préfixe PLAIN:
    return "PLAIN:" + plaintext;
  }
  
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  
  let encrypted = cipher.update(plaintext, "utf8", "base64");
  encrypted += cipher.final("base64");
  
  const authTag = cipher.getAuthTag();
  
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted}`;
}

/**
 * Déchiffre un texte chiffré AES-256-GCM
 * @param {string} ciphertext - Format: iv:authTag:ciphertext (base64)
 * @returns {string} Texte clair
 */
export function decrypt(ciphertext) {
  if (!ciphertext) return "";
  
  if (ciphertext.startsWith("PLAIN:")) {
    return ciphertext.slice(6);
  }
  
  const key = getEncryptionKey();
  if (!key) {
    throw new Error("DFESP_ENCRYPTION_KEY requise pour déchiffrer");
  }
  
  const parts = ciphertext.split(":");
  if (parts.length !== 3) {
    throw new Error("Format chiffré invalide");
  }
  
  const iv = Buffer.from(parts[0], "base64");
  const authTag = Buffer.from(parts[1], "base64");
  const encrypted = parts[2];
  
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  
  let decrypted = decipher.update(encrypted, "base64", "utf8");
  decrypted += decipher.final("utf8");
  
  return decrypted;
}

/**
 * Génère une clé de chiffrement aléatoire (à utiliser une fois, puis stocker)
 * @returns {string} Clé hexadécimale 64 caractères
 */
export function generateEncryptionKey() {
  return crypto.randomBytes(32).toString("hex");
}
