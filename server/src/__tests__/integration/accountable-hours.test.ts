import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import { seedHoursFixture, type HoursFixture } from '../fixtures/hours-fixture'

/**
 * Migration 050 (story 29.3a, AD-3 / AD-4) : table `hour_entries` et vue
 * `accountable_hours`. Une transaction rollbackée par test ; un refus de
 * contrainte par test (la violation annule la transaction).
 */
describe('hour_entries et accountable_hours (migration 050)', () => {
  let fx: HoursFixture

  beforeEach(async () => {
    await startTestTransaction()
    fx = await seedHoursFixture()
  })

  afterEach(rollbackTestTransaction)

  /** Insère une heure déclarée d'alice ; `start`/`end` en expressions SQL. */
  const insertEntry = (start: string, end: string, comment: string | null = null) =>
    query(
      `INSERT INTO hour_entries (user_id, hour_type_id, start_time, end_time, comment, status)
       VALUES ($1, $2, ${start}, ${end}, $3, 'validated')`,
      [fx.users.alice, fx.hourTypes.default, comment],
    )

  it('colonnes : obligatoires et facultatives conformes à AD-3', async () => {
    const columns = await query<{ column_name: string; is_nullable: string }>(
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_name = 'hour_entries' ORDER BY ordinal_position`,
    )
    expect(Object.fromEntries(columns.rows.map((c) => [c.column_name, c.is_nullable]))).toEqual({
      id: 'NO',
      user_id: 'NO',
      hour_type_id: 'NO',
      event_id: 'YES',
      start_time: 'NO',
      end_time: 'NO',
      comment: 'YES',
      created_by: 'YES',
      created_at: 'NO',
      updated_by: 'YES',
      updated_at: 'NO',
      status: 'NO',
      reviewed_by: 'YES',
      reviewed_at: 'YES',
      rejection_reason: 'YES',
      revision: 'NO',
    })
  })

  it('clés étrangères nommées : membre CASCADE, événement et auteurs SET NULL, type RESTRICT', async () => {
    const fks = await query<{ conname: string; confdeltype: string }>(
      `SELECT conname, confdeltype FROM pg_constraint
        WHERE conrelid = 'hour_entries'::regclass AND contype = 'f' ORDER BY conname`,
    )
    expect(Object.fromEntries(fks.rows.map((f) => [f.conname, f.confdeltype]))).toEqual({
      fk_hour_entries_created_by: 'n',
      fk_hour_entries_event: 'n',
      fk_hour_entries_hour_type: 'r',
      fk_hour_entries_reviewed_by: 'n',
      fk_hour_entries_updated_by: 'n',
      fk_hour_entries_user: 'c',
    })
  })

  it('index d’AD-3', async () => {
    const indexes = await query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'hour_entries' ORDER BY indexname`,
    )
    expect(indexes.rows.map((i) => i.indexname)).toEqual([
      'hour_entries_pkey',
      'idx_hour_entries_created_by',
      'idx_hour_entries_event_id',
      'idx_hour_entries_hour_type_id',
      'idx_hour_entries_pending',
      'idx_hour_entries_reviewed_by',
      'idx_hour_entries_start_time',
      'idx_hour_entries_updated_by',
      'idx_hour_entries_user_start',
    ])
  })

  it('accepte une durée de 24 h exactement et un commentaire de 500 caractères', async () => {
    await insertEntry(`'2025-01-01T00:00:00Z'`, `'2025-01-02T00:00:00Z'`, 'x'.repeat(500))
  })

  it.each([
    ['fin égale au début', `'2025-01-01T10:00:00Z'`, `'2025-01-01T10:00:00Z'`, null, 'hour_entries_end_after_start'],
    ['fin avant le début', `'2025-01-01T10:00:00Z'`, `'2025-01-01T09:00:00Z'`, null, 'hour_entries_end_after_start'],
    ['plus de 24 h', `'2025-01-01T00:00:00Z'`, `'2025-01-02T00:01:00Z'`, null, 'hour_entries_max_24h'],
    ['commentaire de 501 caractères', `'2025-01-01T10:00:00Z'`, `'2025-01-01T11:00:00Z'`, 'x'.repeat(501), 'hour_entries_comment_length'],
  ])('refuse %s', async (_label, start, end, comment, constraint) => {
    await expect(insertEntry(start, end, comment)).rejects.toMatchObject({ code: '23514', constraint })
  })

  it('statut : toujours fixé par le serveur (aucun défaut)', async () => {
    await expect(
      query(
        `INSERT INTO hour_entries (user_id, hour_type_id, start_time, end_time)
         VALUES ($1, $2, '2025-01-01T10:00:00Z', '2025-01-01T11:00:00Z')`,
        [fx.users.alice, fx.hourTypes.default],
      ),
    ).rejects.toMatchObject({ code: '23502', column: 'status' })
  })

  it.each([
    ['statut inconnu', `status = 'draft'`, 'hour_entries_status'],
    ['refus sans motif', `status = 'rejected', reviewed_at = NOW()`, 'hour_entries_rejection_complete'],
    ['refus au motif vide', `status = 'rejected', reviewed_at = NOW(), rejection_reason = '  '`, 'hour_entries_rejection_complete'],
    ['refus sans date', `status = 'rejected', rejection_reason = 'x'`, 'hour_entries_rejection_complete'],
    ['motif de 501 caractères', `rejection_reason = repeat('x', 501)`, 'hour_entries_rejection_reason_length'],
  ])('refuse %s', async (_label, assignment, constraint) => {
    await expect(
      query(`UPDATE hour_entries SET ${assignment} WHERE id = $1`, [fx.entries.nextDay]),
    ).rejects.toMatchObject({ code: '23514', constraint })
  })

  it('vues : hour_lines porte tous les statuts, accountable_hours les seules heures validées', async () => {
    const ids = [fx.entries.nextDay, fx.entries.pending, fx.entries.rejected]
    const lines = await query<{ source_id: string; status: string }>(
      'SELECT source_id, status FROM hour_lines WHERE source_id = ANY($1::uuid[])',
      [ids],
    )
    expect(Object.fromEntries(lines.rows.map((row) => [row.source_id, row.status]))).toEqual({
      [fx.entries.nextDay]: 'validated',
      [fx.entries.pending]: 'pending',
      [fx.entries.rejected]: 'rejected',
    })
    const counted = await query('SELECT source_id FROM accountable_hours WHERE source_id = ANY($1::uuid[])', [ids])
    expect(counted.rows).toEqual([{ source_id: fx.entries.nextDay }])
  })

  it('vue accountable_hours : colonnes dans l’ordre d’AD-4, slot_id en dernier', async () => {
    const columns = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'accountable_hours' ORDER BY ordinal_position`,
    )
    expect(columns.rows.map((c) => c.column_name)).toEqual([
      'source',
      'source_id',
      'user_id',
      'hour_type_id',
      'event_id',
      'event_name',
      'start_time',
      'end_time',
      'duration_minutes',
      'is_absent',
      'slot_id',
    ])
  })

  it('vue : une heure déclarée compte, même rattachée à un événement non publié, avec la durée de la vue 047', async () => {
    const rows = await query(
      `SELECT source, user_id, hour_type_id, event_id, event_name, duration_minutes, is_absent, slot_id
         FROM accountable_hours WHERE source_id = ANY($1::uuid[]) ORDER BY duration_minutes`,
      [[fx.entries.draftAttached, fx.entries.nextDay]],
    )
    expect(rows.rows).toEqual([
      {
        source: 'entry',
        user_id: fx.users.alice,
        hour_type_id: fx.hourTypes.default,
        event_id: fx.events.draft,
        event_name: expect.stringContaining('Heures fixture brouillon'),
        duration_minutes: 120,
        is_absent: false,
        slot_id: null,
      },
      {
        source: 'entry',
        user_id: fx.users.alice,
        hour_type_id: fx.hourTypes.training,
        event_id: null,
        event_name: null,
        duration_minutes: 180,
        is_absent: false,
        slot_id: null,
      },
    ])
  })

  it('vue : les réservations comptables y sont, typées et rattachées à leur créneau', async () => {
    const row = await query(
      `SELECT source, hour_type_id, slot_id, duration_minutes FROM accountable_hours WHERE source_id = $1`,
      [fx.bookingId('bruno', 'evening')],
    )
    expect(row.rows).toEqual([
      { source: 'booking', hour_type_id: fx.hourTypes.training, slot_id: fx.slots.evening, duration_minutes: 100 },
    ])
  })

  it('supprimer un événement conserve ses heures déclarées, sans rattachement', async () => {
    await query(`DELETE FROM events WHERE id = $1`, [fx.events.draft])

    const row = await query(`SELECT event_id FROM hour_entries WHERE id = $1`, [fx.entries.draftAttached])
    expect(row.rows).toEqual([{ event_id: null }])
  })

  it('supprimer un membre supprime ses heures ; supprimer l’auteur les garde, sans auteur', async () => {
    await query(`DELETE FROM users WHERE id = $1`, [fx.users.bruno])
    await query(`DELETE FROM users WHERE id = $1`, [fx.users.alice])

    expect((await query(`SELECT 1 FROM hour_entries WHERE user_id = $1`, [fx.users.alice])).rowCount).toBe(0)
    const byAdmin = await query(`SELECT created_by, updated_by FROM hour_entries WHERE id = $1`, [fx.entries.byAdmin])
    expect(byAdmin.rows).toEqual([{ created_by: null, updated_by: null }])
  })
})
