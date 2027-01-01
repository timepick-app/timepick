import nodemailer from 'nodemailer';
import { getSmtpSettings } from '../db/settings.db';
import { getEmailProviderConfig, type EmailProvider } from '../db/email-provider.db';
import { createApiTransport } from './email-transport';
import { getOrganizationName } from './organization.service';
import { getProviderMeta } from './email-transport/descriptors';
import { catalogSecretFieldsResolver } from './email-transport/provider-credentials';
import type { Transporter } from 'nodemailer';

/**
 * Append `ctx=admin` to a URL using the URL parser. Idempotent (re-applying
 * yields the same result) — preserves fragments, existing query params, and
 * URL encoding. See tech-spec "emergency-login-contextual-reveal" F2/F3.
 *
 * Resilient: on a parse failure (relative path, malformed URL, exotic scheme)
 * returns the original link unchanged and logs the failure. An email with a
 * missing admin hint is strictly better than a 500 that prevents delivery
 * entirely (post-adversarial F9/F11).
 */
export function withAdminCtx(link: string): string {
  try {
    const u = new URL(link);
    u.searchParams.set('ctx', 'admin');
    return u.toString();
  } catch (err) {
    console.error('[EmailService] withAdminCtx: unable to parse link, using as-is:', err)
    return link
  }
}

// ---------------------------------------------------------------------------
// Transport cache — simple explicit-invalidation model
// ---------------------------------------------------------------------------

let cachedTransporter: Transporter | null = null;
let transportHealthy: boolean | null = null;
let encryptionKeyMismatch = false;

/** Étiquette de la source du dernier transport construit par buildTransport(). */
export type EmailTransportSource = 'db' | 'env' | 'fallback';
let transportSource: EmailTransportSource | null = null;

/**
 * True when the last SMTP settings read failed to decrypt the stored password
 * with the current `ENCRYPTION_KEY` (GCM auth failure) — distinct from "no SMTP
 * config at all". Cleared on the next successful `getSmtpSettings()` read.
 */
export function getEncryptionKeyMismatch(): boolean {
  return encryptionKeyMismatch
}

/**
 * Active probe of the current transport. Races verify() against a timeout
 * (default 10s for admin/status callers; the setup wizard passes a shorter one).
 * Updates transportHealthy cache. Returns false if no transport can be built.
 */
export async function checkSmtpConnection(timeoutMs = 10_000): Promise<boolean> {
  // Sonde : un transport construit ici (cachedTransporter absent) n'est PAS
  // mis en cache — la mise en cache appartient à getTransporter(), qui seul
  // décide de la durée de vie du transport partagé. On doit donc le fermer
  // nous-mêmes dans un finally, sinon chaque appel (isEmailDeliverable côté
  // wizard, health/admin) laisse fuir un pool de sockets + ses timers : les
  // branches db/env de buildTransport() construisent avec `pool: true`.
  const builtLocally = !cachedTransporter
  const transporter = cachedTransporter ?? await buildTransport()
  if (!transporter) {
    transportHealthy = false
    return false
  }
  try {
    const check = transporter.verify().then(() => true).catch(() => false)
    const timeout = new Promise<false>(resolve => setTimeout(() => resolve(false), timeoutMs))
    const result = await Promise.race([check, timeout])
    transportHealthy = result
    return result
  } finally {
    if (builtLocally) {
      try { transporter.close() } catch { /* ignore close errors */ }
    }
  }
}

/**
 * Setup-wizard delivery signal: can the server actually send email right now?
 * Thin wrapper over checkSmtpConnection() with a short probe timeout — the
 * wizard is interactive, so we don't block it on the 10s admin/status deadline.
 * buildTransport() already encodes both regimes: production without DB SMTP →
 * null → false; dev/test → effective transport (DB/env/local interceptor) → real
 * reachability probe. NB: inherits checkSmtpConnection's transportHealthy
 * side-effect, benign at setup time (no admin UI reads it yet).
 */
export async function isEmailDeliverable(): Promise<boolean> {
  return checkSmtpConnection(2_500)
}

/**
 * Source du dernier transport construit — 'db' (app_config), 'env' (SMTP_* du
 * .env, dev/test) ou 'fallback' (127.0.0.1:1025, dev/test). null si aucun
 * transport (prod sans config) ou cache invalidé sans rebuild. Best-effort :
 * rafraîchie à chaque buildTransport(). Consommée par le wizard pour préciser
 * POURQUOI l'étape SMTP est sautable.
 */
export function getEmailTransportSource(): EmailTransportSource | null {
  return transportSource
}

/**
 * Heuristic: does this error look like an AES-GCM decrypt/auth failure (wrong
 * `ENCRYPTION_KEY`) rather than some other SMTP-settings read failure? Matches
 * Node's `crypto` error messages for a bad auth tag / corrupt ciphertext.
 */
function looksLikeDecryptFailure(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /unable to authenticate|bad decrypt|Unsupported state|wrong final block length/i.test(message)
}

/**
 * Build a fresh nodemailer transport using cascade resolution:
 * 1. DB (app_config) → highest priority
 * 2. .env (SMTP_*) → fallback
 * 3. Env-aware fallback: null in production, local SMTP interceptor (127.0.0.1:1025) in dev/test
 *
 * Chantier C — dispatch provider (E3, insertion AVANT le try SMTP historique
 * ci-dessous) : `email_provider !== 'smtp'` avec une clé API stockée →
 * court-circuite la cascade et construit le transport HTTP (Resend/Brevo).
 * Sans clé → log + cascade SMTP inchangée. `providerKeyMismatch` bloque le
 * reset de `encryptionKeyMismatch` par le try SMTP qui suit quand LA CLÉ
 * PROVIDER (pas le mot de passe SMTP) est indéchiffrable — seul delta
 * autorisé dans le chemin SMTP existant (cf. contrat §5).
 */
async function buildTransport(): Promise<Transporter | null> {
  let providerKeyMismatch = false
  try {
    const { provider, credentials }: { provider: EmailProvider; credentials: Record<string, string> } = await getEmailProviderConfig(catalogSecretFieldsResolver)
    if (provider !== 'smtp') {
      const meta = getProviderMeta(provider)
      const missingRequired = meta?.credentialFields.filter(f => (f.required ?? true) && !credentials[f.key]) ?? []
      if (meta && missingRequired.length === 0) {
        encryptionKeyMismatch = false
        transportSource = 'db'
        return nodemailer.createTransport(createApiTransport(provider, credentials))
      }
      console.error(`[EmailService] email_provider=${provider} sans identifiants complets — cascade SMTP utilisée`)
    }
  } catch (error) {
    if (looksLikeDecryptFailure(error)) {
      providerKeyMismatch = true
      encryptionKeyMismatch = true
      console.error('[EmailService] ENCRYPTION_KEY mismatch — la clé API stockée est indéchiffrable avec la clé courante. Restaurez la clé de chiffrement sauvegardée ou ressaisissez la clé API dans Réglages → Email (runbook B).')
    } else {
      console.error('[EmailService] Failed to read email provider config:', error)
    }
  }

  try {
    const dbSettings = await getSmtpSettings();
    if (!providerKeyMismatch) encryptionKeyMismatch = false;

    if (dbSettings.smtpHost) {
      transportSource = 'db';
      return nodemailer.createTransport({
        host: dbSettings.smtpHost,
        port: parseInt(dbSettings.smtpPort, 10) || 587,
        secure: dbSettings.smtpSecure,
        pool: true,
        socketTimeout: 300_000,
        ...(dbSettings.smtpUser ? { auth: { user: dbSettings.smtpUser, pass: dbSettings.smtpPassword } } : {}),
      });
    }
  } catch (error) {
    if (looksLikeDecryptFailure(error)) {
      encryptionKeyMismatch = true;
      console.error(
        '[EmailService] ENCRYPTION_KEY mismatch — the stored SMTP password cannot be decrypted with the current key. ' +
          'Restore your backed-up encryption key (env var or server/data/encryption.key) or re-enter the SMTP password in Settings → Email.',
      );
    } else {
      console.error('[EmailService] Failed to read SMTP settings:', error);
    }
  }

  // Production : la DB est la source unique. Pas de fallback env/legacy.
  if (process.env.NODE_ENV === 'production') {
    console.error('[EmailService] No SMTP config found in production. Emails will not be sent.')
    transportSource = null
    return null
  }

  // Dev/test uniquement : fallback env (SMTP_*) puis intercepteur SMTP local (127.0.0.1:1025).
  if (process.env.SMTP_HOST) {
    transportSource = 'env';
    return nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      secure: process.env.SMTP_SECURE === 'true',
      pool: true,
      socketTimeout: 300_000,
      ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' } } : {}),
    });
  }

  // Dev/test: fallback to a local SMTP interceptor (e.g. Mailpit) on 127.0.0.1:1025
  transportSource = 'fallback';
  return nodemailer.createTransport({
    host: '127.0.0.1',
    port: 1025,
    secure: false,
    ignoreTLS: true,
  });
}

/**
 * Backward-compat wrapper used by existing tests. Throws when no transport
 * is available, preserving the pre-refactor contract.
 */
export async function createSmtpTransport(): Promise<Transporter> {
  const t = await buildTransport()
  if (!t) throw new Error('[EmailService] No SMTP transport available')
  return t
}

/**
 * Gets the cached transporter, verifying on first use.
 * Returns null when verification fails (callers must handle no-transport case).
 */
export async function getTransporter(): Promise<Transporter | null> {
  if (cachedTransporter && transportHealthy === true) return cachedTransporter
  if (cachedTransporter && transportHealthy === null) {
    try {
      await cachedTransporter.verify()
      transportHealthy = true
      return cachedTransporter
    } catch {
      transportHealthy = false
      try { cachedTransporter.close() } catch { /* ignore */ }
      cachedTransporter = null
    }
  }

  // transportHealthy === false with a stale cached transporter → rebuild
  if (cachedTransporter) {
    try { cachedTransporter.close() } catch { /* ignore */ }
    cachedTransporter = null
  }

  const t = await buildTransport()
  if (!t) { transportHealthy = false; return null }

  try {
    await t.verify()
    transportHealthy = true
    cachedTransporter = t
    return cachedTransporter
  } catch {
    transportHealthy = false
    try { t.close() } catch { /* ignore */ }
    return null
  }
}

/**
 * Invalidate the transport cache. Called by settings controller
 * after admin saves new SMTP settings or clears config.
 */
export function invalidateTransportCache(): void {
  if (cachedTransporter) {
    try { cachedTransporter.close() } catch { /* ignore close errors */ }
  }
  cachedTransporter = null;
  transportHealthy = null;
  transportSource = null;
}

/**
 * Returns the cached transport health status without triggering a probe.
 * null = never verified, true = verified ok, false = verification failed.
 */
export function getTransportStatus(): { healthy: boolean | null } {
  return { healthy: transportHealthy }
}

/**
 * Traduit une erreur SMTP (nodemailer/Node) en message français actionnable,
 * en conservant le code technique en suffixe entre parenthèses pour que
 * l'ops garde sa diagnosticabilité (modèle : `http-transport.ts` —
 * « Authentification refusée (401) »). Lit `err.code` en priorité et
 * retombe sur une détection par sous-chaîne du message quand `code` est
 * absent.
 *
 * Exportée et utilisée par `sendSmtpTest`, atteinte à la fois par le wizard
 * (setup-smtp.controller) et par le panneau admin (settings.controller) :
 * les deux écrans reçoivent désormais le même message français — la chaîne
 * machine brute de nodemailer n'était pas plus à sa place dans l'un que
 * dans l'autre.
 */
export function describeSmtpError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  // `err.code` sans cast : `in` narrowing, on ne garde que si c'est une chaîne.
  const code = err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : undefined

  // Timeout AVANT refus de connexion : un délai dépassé peut aussi trahir
  // un pare-feu qui absorbe les paquets silencieusement plutôt qu'un simple
  // refus — la distinction est volontaire, demandée explicitement par le plan.
  if (code === 'ETIMEDOUT' || /greeting never received|connection timeout|etimedout/i.test(message)) {
    return `Délai d'attente dépassé : le serveur SMTP n'a pas répondu à temps. Vérifiez l'hôte et le port, ou un pare-feu qui bloquerait silencieusement la connexion (${code ?? 'ETIMEDOUT'})`
  }

  if (code === 'ECONNREFUSED' || /econnrefused|connection refused/i.test(message)) {
    return `Connexion refusée : le serveur a répondu mais rien n'écoute sur ce port. Vérifiez l'hôte et le port SMTP (${code ?? 'ECONNREFUSED'})`
  }

  if (code === 'EAUTH' || /invalid login|authentication failed/i.test(message)) {
    return `Authentification refusée : vérifiez l'identifiant et le mot de passe SMTP (${code ?? 'EAUTH'})`
  }

  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || /enotfound|eai_again|getaddrinfo/i.test(message)) {
    return `Nom d'hôte SMTP introuvable (échec de résolution DNS) : vérifiez l'adresse du serveur (${code ?? 'ENOTFOUND'})`
  }

  if (
    code === 'ESOCKET'
    || /self.signed certificate|err_tls_cert_altname_invalid|depth_zero_self_signed_cert/i.test(message)
  ) {
    return `Échec de la connexion sécurisée (TLS) : vérifiez le réglage « connexion sécurisée » et le port SMTP (${code ?? 'ESOCKET'})`
  }

  if (code === 'EENVELOPE') {
    return `Adresse d'expéditeur ou de destinataire refusée par le serveur SMTP (${code})`
  }

  // Code inconnu : on ne l'avale jamais — message brut conservé tel quel,
  // sans le préfixe « Erreur: » redondant ; code technique ajouté en
  // suffixe s'il existe et n'apparaît pas déjà dans le message.
  return code && !message.includes(code) ? `${message} (${code})` : message
}

export interface SmtpTestParams {
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser?: string
  smtpPassword?: string
  smtpFromName?: string
  smtpFromEmail?: string
}

/** Teste une connexion SMTP avec des paramètres ad-hoc et envoie à `recipient`
 *  le corps (html + text) fourni par l'orchestrateur. Ne lève jamais :
 *  retourne { success, message }. */
export async function sendSmtpTest(
  params: SmtpTestParams,
  recipient: string,
  body: { html: string; text: string },
): Promise<{ success: boolean; message: string }> {
  const transport = nodemailer.createTransport({
    host: params.smtpHost,
    port: params.smtpPort,
    secure: params.smtpSecure,
    auth: params.smtpUser ? { user: params.smtpUser, pass: params.smtpPassword || '' } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  })
  try {
    await transport.verify()
    await transport.sendMail({
      from: await formatFrom(params.smtpFromName, params.smtpFromEmail || recipient),
      to: recipient,
      subject: 'Test SMTP - TimePick',
      html: body.html,
      text: body.text,
    })
    return { success: true, message: 'Connexion réussie' }
  } catch (err) {
    return { success: false, message: describeSmtpError(err) }
  } finally {
    transport.close()
  }
}

export interface ProviderTestParams {
  provider: Exclude<EmailProvider, 'smtp'>
  credentials: Record<string, string>
  fromName?: string
  fromEmail?: string
}

/** Teste un provider API email HTTP ad-hoc et envoie à `recipient` le corps
 *  (html + text) fourni par l'orchestrateur. Miroir de sendSmtpTest pour le
 *  transport HTTP : verify() (sonde du descripteur, skip→true si absente)
 *  PUIS un vrai envoi. Ne lève jamais : retourne { success, message }. */
export async function sendProviderTest(
  params: ProviderTestParams,
  recipient: string,
  body: { html: string; text: string },
): Promise<{ success: boolean; message: string }> {
  let transport: Transporter | undefined
  try {
    transport = nodemailer.createTransport(createApiTransport(params.provider, params.credentials))
    await transport.verify()
    await transport.sendMail({
      from: await formatFrom(params.fromName, params.fromEmail || recipient),
      to: recipient,
      subject: `Test ${getProviderMeta(params.provider)?.label ?? params.provider} - TimePick`,
      html: body.html,
      text: body.text,
    })
    return { success: true, message: 'Connexion réussie' }
  } catch (err) {
    return { success: false, message: err instanceof Error ? err.message : 'Erreur inconnue' }
  } finally {
    transport?.close()
  }
}

/**
 * Attempts to send via the given transporter. On connection errors (ECONNECTION,
 * ECONNRESET), invalidates the cache and retries once with a fresh transport.
 * Returns true on success, false on final failure.
 */
type MailOptions = Parameters<Transporter['sendMail']>[0]

export async function sendMailWithFallback(transporter: Transporter, options: MailOptions): Promise<boolean> {
  try {
    await transporter.sendMail(options)
    return true
  } catch (error: unknown) {
    const e = error as { code?: string }
    if (e.code === 'ECONNECTION' || e.code === 'ECONNRESET') {
      invalidateTransportCache()
      const fresh = await getTransporter()
      if (!fresh) return false
      try {
        await fresh.sendMail(options)
        return true
      } catch (retryErr) {
        console.error('[EmailService] sendMail retry failed:', { to: options.to, error: retryErr })
        return false
      }
    }
    console.error('[EmailService] sendMail error:', { to: options.to, error })
    return false
  }
}

// ---------------------------------------------------------------------------
// Configurable sender address
// ---------------------------------------------------------------------------

/** En-tête From : le nom choisi, sinon celui de l'organisation, sinon « TimePick ». */
async function formatFrom(name: string | undefined, email: string): Promise<string> {
  const displayed = name?.trim() || (await getOrganizationName().catch(() => '')) || 'TimePick'
  return `"${displayed.replace(/["\\]/g, '\\$&')}" <${email}>`
}

/**
 * Resolves the "from" address for emails:
 * 1. DB settings (smtp_from_name + smtp_from_email)
 * 2. .env (SMTP_FROM_NAME + SMTP_FROM_EMAIL or EMAIL_FROM)
 * 3. Default: noreply@example.com
 *
 * Relu à chaque envoi, sans cache : un réglage changé s'applique aux e-mails
 * suivants, et une lecture en échec ne fausse que l'e-mail en cours.
 */
export async function getFromAddress(): Promise<string> {
  try {
    const { smtpFromName, smtpFromEmail } = await getSmtpSettings()
    if (smtpFromEmail) return await formatFrom(smtpFromName, smtpFromEmail)
  } catch (error) {
    console.error('[EmailService] Expéditeur illisible en base, adresse de secours utilisée :', error)
  }

  // Production : retourner le défaut sans exposer les vars d'env.
  if (process.env.NODE_ENV !== 'production') {
    if (process.env.SMTP_FROM_EMAIL) return formatFrom(process.env.SMTP_FROM_NAME, process.env.SMTP_FROM_EMAIL)
    if (process.env.EMAIL_FROM) return process.env.EMAIL_FROM
  }
  return formatFrom('', 'noreply@example.com')
}
