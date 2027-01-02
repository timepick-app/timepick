/**
 * Integration tests for migration 006_email_refactoring.sql
 *
 * Story: E1.S1 / 22.1 — Email Refactoring Foundation
 *
 * Covers ACs 1, 3, 4, 5, 6, 7. Uses the existing timepick_test database
 * (managed by globalSetup.js) which has already applied migration 006 by the
 * time these tests run.
 *
 */

import fs from 'fs'
import path from 'path'
import mjml2html from 'mjml'
import { query } from '../../db'

// We deliberately import `mjml2html` directly rather than the project's
// `compileMjml()` from services/mjml-compile.service.ts, because that module
// pulls in isomorphic-dompurify → jsdom → @exodus/bytes (ESM-only) which
// Jest's CJS transform cannot parse. See unit/mjml-compile.service.test.ts
// for the same workaround. The MJML compile sanity check below validates
// only that the seed bodies are syntactically valid MJML — the DOMPurify
// pass is exercised in production code paths, not here.

const MIGRATION_PATH = path.resolve(__dirname, '../../migrations/006_email_refactoring.sql')
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, 'utf8')

// Migration 022 retire email_brand_settings.background_color. La SQL est chargée
// ici pour re-retirer la colonne dans l'afterAll de la suite 006 (qui l'avait
// temporairement restaurée via beforeAll pour valider l'idempotence du SQL 006).
const MIGRATION_022_PATH = path.resolve(__dirname, '../../migrations/022_drop_email_brand_background_color.sql')
const MIGRATION_022_SQL = fs.readFileSync(MIGRATION_022_PATH, 'utf8')


const EXPECTED_TEMPLATE_KEYS = [
  'invitation',
  'magic_link_login',
  'reservation_confirmation',
  'cancellation_confirmation',
  'account_created',
  'slot_modification',
  'role_promoted',
  'role_demoted',
  'unregistration_confirmation',
  'attendance_absent',
  'attendance_restored',
  'attendance_recorded',
  'hour_entry_rejected',
  'hour_entry_restored',
] as const

// Migration 022 — couverture forward : la colonne background_color est absente
// du schéma live (globalSetup applique 006→022 ; 022 l'a retirée). Déclaré AVANT
// le describe 006, dont le beforeAll ré-ajoute temporairement la colonne.
describe('Migration 022 — Drop email_brand_settings.background_color', () => {
  it('forward : la colonne background_color est absente du schéma live', async () => {
    const { rows } = await query(
      `SELECT 1
       FROM information_schema.columns
       WHERE table_name = 'email_brand_settings'
         AND column_name = 'background_color'`,
    )
    expect(rows).toEqual([])
  })
})

describe('Migration 006 — Email Refactoring (E1.S1)', () => {
  afterAll(async () => {
    // Retire la colonne background_color ajoutée par beforeAll pour rétablir l'état live (post-022).
    await query(MIGRATION_022_SQL)
  })

  // V0.1 — le schéma est reconstruit à neuf (init-db / prepare-test-db jouent
  // TOUTES les migrations dans l'ordre 006→022) ; il n'existe pas de replay
  // incrémental en prod. Ce describe valide la migration 006 contre SON schéma :
  // 022 (globalSetup) ayant déjà retiré background_color, on la restaure le temps
  // de rejouer 006 (dont le seed brand cite la colonne). L'afterAll ré-applique
  // 022 pour rétablir l'état live.
  beforeAll(async () => {
    await query(
      `ALTER TABLE email_brand_settings ADD COLUMN IF NOT EXISTS background_color VARCHAR(7) NOT NULL DEFAULT '#ffffff'`,
    )
  })

  describe('Schema — email_brand_settings', () => {
    it('exposes the expected columns with correct types, nullability, and varchar lengths', async () => {
      const { rows } = await query(
        `SELECT column_name, data_type, is_nullable, column_default, character_maximum_length
         FROM information_schema.columns
         WHERE table_name = 'email_brand_settings'
         ORDER BY ordinal_position`
      )
      const byName = Object.fromEntries(rows.map((r: any) => [r.column_name, r]))

      expect(byName.id).toMatchObject({ data_type: 'integer', is_nullable: 'NO' })
      expect(byName.logo_url).toMatchObject({ data_type: 'text', is_nullable: 'YES' })
      expect(byName.primary_color).toMatchObject({
        data_type: 'character varying',
        is_nullable: 'NO',
        character_maximum_length: 7,
      })
      expect(byName.font_family).toMatchObject({
        data_type: 'character varying',
        is_nullable: 'NO',
        character_maximum_length: 64,
      })
      expect(byName.button_border_radius).toMatchObject({
        data_type: 'smallint',
        is_nullable: 'NO',
      })
      expect(byName.created_at).toMatchObject({
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
      })
      expect(byName.updated_at).toMatchObject({
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
      })
    })

    it('enforces the singleton invariant via CHECK (id = 1)', async () => {
      const { rows } = await query(
        `SELECT pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         WHERE t.relname = 'email_brand_settings'
           AND c.conname = 'email_brand_settings_singleton'`
      )
      expect(rows).toHaveLength(1)
      expect(rows[0].def).toMatch(/CHECK \(\(?id = 1\)?\)/)

      // Functional check: trying to insert id=2 must fail.
      await expect(
        query(
          `INSERT INTO email_brand_settings (id, primary_color, font_family, button_border_radius)
           VALUES (2, '#000000', 'Arial', 4)`
        )
      ).rejects.toThrow()
    })
  })

  describe('Schema — email_templates', () => {
    it('exposes the expected columns with correct types, nullability, and varchar lengths', async () => {
      const { rows } = await query(
        `SELECT column_name, data_type, is_nullable, character_maximum_length
         FROM information_schema.columns
         WHERE table_name = 'email_templates'
         ORDER BY ordinal_position`
      )
      const byName = Object.fromEntries(rows.map((r: any) => [r.column_name, r]))

      expect(byName.template_key).toMatchObject({
        data_type: 'character varying',
        is_nullable: 'NO',
        character_maximum_length: 64,
      })
      expect(byName.body_mjml).toMatchObject({ data_type: 'text', is_nullable: 'NO' })
      expect(byName.default_body_mjml).toMatchObject({
        data_type: 'text',
        is_nullable: 'NO',
      })
    })

    it('declares template_key as the primary key', async () => {
      const { rows } = await query(
        `SELECT a.attname AS column_name
         FROM pg_index i
         JOIN pg_class t ON t.oid = i.indrelid
         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(i.indkey)
         WHERE t.relname = 'email_templates' AND i.indisprimary`
      )
      expect(rows.map((r: any) => r.column_name)).toEqual(['template_key'])
    })

    it('rejects unknown template_key values via CHECK constraint', async () => {
      await expect(
        query(
          `INSERT INTO email_templates (template_key, body_mjml, default_body_mjml)
           VALUES ('not_a_real_key', '<mj-text>x</mj-text>', '<mj-text>x</mj-text>')`
        )
      ).rejects.toThrow()
    })
  })

  describe('Schema — events.invitation_mjml', () => {
    it('adds events.invitation_mjml as nullable TEXT (legacy invitation_template dropped in migration 008)', async () => {
      const { rows } = await query(
        `SELECT column_name, data_type, is_nullable
         FROM information_schema.columns
         WHERE table_name = 'events'
           AND column_name IN ('invitation_mjml', 'invitation_template')`
      )
      const byName = Object.fromEntries(rows.map((r: any) => [r.column_name, r]))

      expect(byName.invitation_mjml).toMatchObject({
        data_type: 'text',
        is_nullable: 'YES',
      })
      // Story 25-3 / E4.S3: the legacy column is dropped by migration 008.
      expect(byName.invitation_template).toBeUndefined()
    })
  })

  describe('Seeds', () => {
    it('seeds exactly one row in email_brand_settings with factory defaults', async () => {
      const count = await query(`SELECT COUNT(*)::int AS c FROM email_brand_settings`)
      expect(count.rows[0].c).toBe(1)

      const { rows } = await query(`SELECT * FROM email_brand_settings WHERE id = 1`)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: 1,
        logo_url: null,
        primary_color: '#18181b',
        font_family: 'Inter, Arial, sans-serif',
        button_border_radius: 4,
      })
    })

    it('seeds exactly thirteen rows in email_templates with body_mjml = default_body_mjml', async () => {
      const count = await query(`SELECT COUNT(*)::int AS c FROM email_templates`)
      expect(count.rows[0].c).toBe(14)

      const { rows } = await query(
        `SELECT template_key, body_mjml, default_body_mjml
         FROM email_templates
         ORDER BY template_key`
      )
      expect(rows.map((r: any) => r.template_key).sort()).toEqual(
        [...EXPECTED_TEMPLATE_KEYS].sort()
      )
      for (const row of rows) {
        expect(row.body_mjml).toBe(row.default_body_mjml)
        expect(row.body_mjml.length).toBeGreaterThan(0)
      }
    })
  })

  describe('Idempotency', () => {
    it('re-running 006 SQL post-027 raises (magic_link_recovery violates the shrunk CHECK) and preserves row count', async () => {
      // 027 a retiré 'magic_link_recovery' de la CHECK et supprimé sa row ; 028 a
      // ajouté 'unregistration_confirmation', 048 'attendance_absent' et
      // 'attendance_restored', 066 'attendance_recorded', 070 'hour_entry_rejected', 072 'hour_entry_restored' → email_templates compte 14 rows.
      // Re-run du SQL 006 (qui seed magic_link_recovery via ON CONFLICT DO NOTHING) :
      // la row ayant été supprimée, il n'y a pas de conflit → INSERT tenté → rejeté
      // par la CHECK (sans magic_link_recovery). L'INSERT atomique échoue ; 14 rows préservées.
      await expect(query(MIGRATION_SQL)).rejects.toThrow()

      const brand = await query(`SELECT COUNT(*)::int AS c FROM email_brand_settings`)
      const tmpl = await query(`SELECT COUNT(*)::int AS c FROM email_templates`)
      expect(brand.rows[0].c).toBe(1)
      expect(tmpl.rows[0].c).toBe(14)
    })
  })

  describe('Seed MJML compiles cleanly', () => {
    it('every factory body wraps into a valid MJML document under strict validation', async () => {
      const { rows } = await query(
        `SELECT template_key, default_body_mjml FROM email_templates`
      )
      for (const row of rows) {
        // Strip le marqueur d'éditeur `data-part-kind` AVANT de valider, comme le
        // fait la production `compileMjml` (mjml-compile.service.ts) : MJML 5.x
        // rejette ce data-* sur mj-section même en soft, et il n'a aucun rôle de
        // rendu. La validation strict couvre alors le vrai MJML du seed factory.
        const cleaned = row.default_body_mjml.replace(
          /\s+data-part-kind="(?:header|body|footer)"/g,
          '',
        )
        const wrapped = `<mjml><mj-body>${cleaned}</mj-body></mjml>`
        const result = await mjml2html(wrapped, { validationLevel: 'strict' })
        expect(result.errors ?? []).toEqual([])
        expect(result.html.length).toBeGreaterThan(0)
      }
    })
  })

  describe('Documentation — COMMENT ON (AC8)', () => {
    it('attaches a non-trivial COMMENT ON TABLE for each new table', async () => {
      for (const table of ['email_brand_settings', 'email_templates']) {
        const { rows } = await query(
          `SELECT pgd.description
           FROM pg_description pgd
           JOIN pg_class pc ON pc.oid = pgd.objoid
           WHERE pc.relname = $1
             AND pgd.objsubid = 0`,
          [table]
        )
        expect(rows).toHaveLength(1)
        expect(rows[0].description).toBeTruthy()
        expect(rows[0].description.length).toBeGreaterThan(20)
      }
    })

    it('attaches a non-trivial COMMENT ON COLUMN for each documented column', async () => {
      const documentedColumns: Array<[string, string]> = [
        ['email_brand_settings', 'id'],
        ['email_brand_settings', 'logo_url'],
        ['email_brand_settings', 'primary_color'],
        ['email_brand_settings', 'font_family'],
        ['email_brand_settings', 'button_border_radius'],
        ['email_templates', 'template_key'],
        ['email_templates', 'body_mjml'],
        ['email_templates', 'default_body_mjml'],
        ['events', 'invitation_mjml'],
      ]
      for (const [table, column] of documentedColumns) {
        const { rows } = await query(
          `SELECT pgd.description
           FROM pg_description pgd
           JOIN pg_class pc ON pc.oid = pgd.objoid
           JOIN pg_attribute pa ON pa.attrelid = pc.oid AND pa.attnum = pgd.objsubid
           WHERE pc.relname = $1 AND pa.attname = $2`,
          [table, column]
        )
        expect(rows).toHaveLength(1)
        expect(rows[0].description).toBeTruthy()
        expect(rows[0].description.length).toBeGreaterThan(10)
      }
    })
  })
})

// Migration 053 — libellés par destination et lien « Mon espace » stylé (D6).
// Inverse exact, pour reconstruire l'état d'avant 053 depuis l'état courant.
const OLD_LINK_STYLE = 'style="display:inline-block;padding:6px 0">Mon espace</a>'
const NEW_LINK_STYLE = 'style="display:inline-block;padding:6px 0;color:#333333;text-decoration:underline">Mon espace</a>'
const BUTTONS_053 = [
  ['{{magic_link}}', 'Me connecter'],
  ['{{member_space_url}}', 'Mon espace'],
  ['{{login_url}}', 'Ouvrir la page de connexion'],
] as const
const button = (href: string, label: string) => `<mj-button href="${href}" font-weight="bold" padding="20px 0">${label}</mj-button>`
const before053 = (body: string) =>
  BUTTONS_053.reduce(
    (acc, [href, label]) => acc.split(button(href, label)).join(button(href, 'Accéder à mon espace')),
    body.split(NEW_LINK_STYLE).join(OLD_LINK_STYLE),
  )

// Migration 052 — lien « Mon espace » (story 29.10, AD-10). La base de test a
// déjà joué 052 puis 053 : on reconstruit l'état d'avant 052 (053 défaite, lien
// retiré, boutons rendus à {{login_url}}), on personnalise quelques lignes,
// puis on rejoue le SQL ; le résultat attendu est l'état d'avant 053.
describe('Migration 052 — lien « Mon espace » dans les e-mails membres', () => {
  const MIGRATION_052_SQL = fs.readFileSync(
    path.resolve(__dirname, '../../migrations/052_member_space_link.sql'),
    'utf8',
  )
  const LINK = '<mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>'
  const before052 = (body: string) =>
    body
      .split(`\n    ${LINK}`).join('')
      .split(LINK).join('')
      .split('<mj-button href="{{member_space_url}}"').join('<mj-button href="{{login_url}}"')

  type Row = { template_key: string; body_mjml: string; default_body_mjml: string; subject: string | null }
  let snapshot: Row[] = []
  const byKey = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.template_key, r]))
  const readRows = async () =>
    byKey((await query<Row>(`SELECT template_key, body_mjml, default_body_mjml, subject FROM email_templates`)).rows)

  beforeAll(async () => {
    snapshot = (await query<Row>(`SELECT template_key, body_mjml, default_body_mjml, subject FROM email_templates`)).rows
  })

  afterAll(async () => {
    for (const r of snapshot) {
      await query(
        `UPDATE email_templates SET body_mjml = $2, default_body_mjml = $3, subject = $4 WHERE template_key = $1`,
        [r.template_key, r.body_mjml, r.default_body_mjml, r.subject],
      )
    }
  })

  it("met à jour les modèles d'usine, préserve les personnalisations et ne touche ni la connexion ni la promotion", async () => {
    const pre053 = snapshot.map((r) => ({ ...r, body_mjml: before053(r.body_mjml), default_body_mjml: before053(r.default_body_mjml) }))
    const factory = byKey(pre053)
    for (const r of pre053) {
      const pre = before052(r.default_body_mjml)
      await query(
        `UPDATE email_templates SET body_mjml = $2, default_body_mjml = $2, subject = NULL WHERE template_key = $1`,
        [r.template_key, pre],
      )
    }
    const customInvitation = before052(factory.invitation.default_body_mjml).replace('Bonjour', 'Salut')
    await query(`UPDATE email_templates SET body_mjml = $1 WHERE template_key = 'invitation'`, [customInvitation])
    const customIntro = (body: string) => body.replace(/(<!-- INTRO:START -->\s*<mj-text[^>]*>)[\s\S]*?(<\/mj-text>)/, '$1Accroche maison$2')
    await query(`UPDATE email_templates SET body_mjml = $1 WHERE template_key = 'cancellation_confirmation'`, [
      customIntro(before052(factory.cancellation_confirmation.default_body_mjml)),
    ])
    await query(`UPDATE email_templates SET subject = 'Objet maison' WHERE template_key = 'reservation_confirmation'`)

    await query(MIGRATION_052_SQL)
    // Rejouée : aucun lien en double (la restauration des tests la rejoue).
    await query(MIGRATION_052_SQL)
    const after = await readRows()

    // Versions d'usine : toutes égales au contenu d'usine d'avant 053
    // (attendance_recorded, semé par 066, hour_entry_rejected, par 070, et hour_entry_restored, par 072, n'ont jamais existé sans leur lien).
    for (const r of pre053.filter((row) => !['attendance_recorded', 'hour_entry_rejected', 'hour_entry_restored'].includes(row.template_key))) {
      expect({ key: r.template_key, def: after[r.template_key].default_body_mjml }).toEqual({ key: r.template_key, def: r.default_body_mjml })
    }
    // Corps encore d'usine (objet seul personnalisé compris) : migrés.
    for (const key of ['reservation_confirmation', 'account_created', 'unregistration_confirmation', 'slot_modification', 'role_demoted', 'attendance_absent', 'attendance_restored']) {
      expect({ key, body: after[key].body_mjml }).toEqual({ key, body: factory[key].default_body_mjml })
      expect(after[key].body_mjml).toContain('href="{{member_space_url}}"')
    }
    expect(after.reservation_confirmation.subject).toBe('Objet maison')
    // Invitation personnalisée : intacte.
    expect(after.invitation.body_mjml).toBe(customInvitation)
    // Modèle système personnalisé : accroche conservée, partie figée migrée.
    expect(after.cancellation_confirmation.body_mjml).toBe(customIntro(factory.cancellation_confirmation.default_body_mjml))
    // Exclus : identiques et sans lien vers l'espace.
    for (const key of ['magic_link_login', 'role_promoted']) {
      expect(after[key].body_mjml).toBe(factory[key].default_body_mjml)
      expect(after[key].body_mjml).not.toContain('member_space_url')
    }
  })
})

describe('Migration 053 — un libellé par destination, lien « Mon espace » à l’encre', () => {
  const MIGRATION_053_SQL = fs.readFileSync(
    path.resolve(__dirname, '../../migrations/053_email_link_labels.sql'),
    'utf8',
  )
  type Row = { template_key: string; body_mjml: string; default_body_mjml: string }
  let snapshot: Row[] = []
  const byKey = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.template_key, r]))

  beforeAll(async () => {
    snapshot = (await query<Row>(`SELECT template_key, body_mjml, default_body_mjml FROM email_templates`)).rows
  })

  afterAll(async () => {
    for (const r of snapshot) {
      await query(`UPDATE email_templates SET body_mjml = $2, default_body_mjml = $3 WHERE template_key = $1`, [
        r.template_key,
        r.body_mjml,
        r.default_body_mjml,
      ])
    }
  })

  it("renomme les boutons selon leur destination, stylise le lien, respecte les corps libres personnalisés", async () => {
    const factory = byKey(snapshot)
    for (const r of snapshot) {
      const pre = before053(r.default_body_mjml)
      await query(`UPDATE email_templates SET body_mjml = $2, default_body_mjml = $2 WHERE template_key = $1`, [r.template_key, pre])
    }
    // Invitation personnalisée (corps libre) : jamais modifiée.
    const customInvitation = before053(factory.invitation.default_body_mjml).replace('Bonjour', 'Salut')
    await query(`UPDATE email_templates SET body_mjml = $1 WHERE template_key = 'invitation'`, [customInvitation])
    // Modèle système à accroche personnalisée : partie figée migrée, accroche conservée.
    const customIntro = (body: string) => body.replace(/(<!-- INTRO:START -->\s*<mj-text[^>]*>)[\s\S]*?(<\/mj-text>)/, '$1Accroche maison$2')
    await query(`UPDATE email_templates SET body_mjml = $1 WHERE template_key = 'attendance_absent'`, [
      customIntro(before053(factory.attendance_absent.default_body_mjml)),
    ])

    await query(MIGRATION_053_SQL)
    await query(MIGRATION_053_SQL) // idempotente
    const after = byKey((await query<Row>(`SELECT template_key, body_mjml, default_body_mjml FROM email_templates`)).rows)

    for (const r of snapshot) {
      expect({ key: r.template_key, def: after[r.template_key].default_body_mjml }).toEqual({ key: r.template_key, def: r.default_body_mjml })
      expect(after[r.template_key].default_body_mjml).not.toContain('Accéder à mon espace')
    }
    for (const key of Object.keys(factory).filter((k) => !['invitation', 'attendance_absent'].includes(k))) {
      expect({ key, body: after[key].body_mjml }).toEqual({ key, body: factory[key].default_body_mjml })
    }
    expect(after.invitation.body_mjml).toBe(customInvitation)
    expect(after.attendance_absent.body_mjml).toBe(customIntro(factory.attendance_absent.default_body_mjml))
    expect(after.magic_link_login.body_mjml).toContain(button('{{magic_link}}', 'Me connecter'))
    expect(after.role_promoted.body_mjml).toContain(button('{{login_url}}', 'Ouvrir la page de connexion'))
    expect(after.role_demoted.body_mjml).toContain(button('{{member_space_url}}', 'Mon espace'))
    expect(after.reservation_confirmation.body_mjml).toContain(NEW_LINK_STYLE)
  })
})

describe.each([
  { migration: '063_confirmation_slot_description', key: 'reservation_confirmation', intro: 'votre réservation est confirmée :' },
  { migration: '064_unregistration_slot_description', key: 'unregistration_confirmation', intro: 'votre réservation a été annulée :' },
  { migration: '065_cancellation_slot_description', key: 'cancellation_confirmation', intro: 'nous vous informons que le créneau de participation suivant a été annulé :' },
])('Migration $migration — description du créneau dans $key', ({ migration, key, intro }) => {
  const MIGRATION_SQL = fs.readFileSync(
    path.resolve(__dirname, `../../migrations/${migration}.sql`),
    'utf8',
  )
  const LINE = '    <mj-text padding-bottom="8px">{{slot_description}}</mj-text>\n'
  const read = async () =>
    (await query<{ body_mjml: string; default_body_mjml: string }>(
      `SELECT body_mjml, default_body_mjml FROM email_templates WHERE template_key = $1`,
      [key],
    )).rows[0]
  const write = (body: string, def: string) =>
    query(`UPDATE email_templates SET body_mjml = $1, default_body_mjml = $2 WHERE template_key = $3`, [body, def, key])

  it("ajoute la ligne une seule fois, y compris sous une accroche personnalisée ; laisse un corps sans bloc figé", async () => {
    const factory = await read()
    try {
      expect(factory.default_body_mjml).toContain(LINE)
      expect(factory.default_body_mjml).toContain(intro)
      const before = factory.default_body_mjml.replace(LINE, '')
      const custom = (body: string) => body.replace(intro, 'accroche maison :')
      await write(custom(before), before)
      await query(MIGRATION_SQL)
      await query(MIGRATION_SQL)
      expect(await read()).toEqual({ body_mjml: custom(factory.default_body_mjml), default_body_mjml: factory.default_body_mjml })

      const legacy = '<mj-section><mj-column><mj-text>Créneau : {{slot_date}} {{slot_time}}</mj-text></mj-column></mj-section>'
      await write(legacy, before)
      await query(MIGRATION_SQL)
      expect((await read()).body_mjml).toBe(legacy)
    } finally {
      await write(factory.body_mjml, factory.default_body_mjml)
    }
  })
})
