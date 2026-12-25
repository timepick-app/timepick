import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { Pool } from 'pg'

/** Accès à la page de lecture : un seul mot de passe, gardé haché dans les réglages. */

const derive = promisify<string, Buffer, number, Buffer>(scrypt)
const KEY_LENGTH = 32
const HASH = /^scrypt:([0-9a-f]{32}):([0-9a-f]{64})$/
const SESSION_HOURS = 12

export const SESSION_SECONDS = SESSION_HOURS * 3600
export const isPasswordHash = (value: string) => HASH.test(value)

/** Mot de passe aléatoire et son hachage, à poser dans `ADMIN_PASSWORD_HASH`. */
export async function generatePassword(): Promise<{ password: string; hash: string }> {
  const password = randomBytes(24).toString('base64url')
  const salt = randomBytes(16)
  return { password, hash: `scrypt:${salt.toString('hex')}:${(await derive(password, salt, KEY_LENGTH)).toString('hex')}` }
}

export async function checkPassword(password: string, hash: string): Promise<boolean> {
  const [, salt, expected] = HASH.exec(hash)!
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), KEY_LENGTH), Buffer.from(expected, 'hex'))
}

/** Le mot de passe entre dans l'empreinte : en changer ferme toutes les sessions. */
const hashToken = (token: string, passwordHash: string) =>
  createHash('sha256').update(`${token}:${passwordHash}`).digest()

export async function openSession(pool: Pool, passwordHash: string): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await pool.query(`INSERT INTO sessions (token_hash, expires_at) VALUES ($1, now() + interval '${SESSION_HOURS} hours')`, [
    hashToken(token, passwordHash),
  ])
  return token
}

export async function isSessionOpen(pool: Pool, token: string, passwordHash: string): Promise<boolean> {
  const { rows } = await pool.query('SELECT 1 FROM sessions WHERE token_hash = $1 AND expires_at > now()', [hashToken(token, passwordHash)])
  return rows.length > 0
}

export async function closeSession(pool: Pool, token: string, passwordHash: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token, passwordHash)])
}
