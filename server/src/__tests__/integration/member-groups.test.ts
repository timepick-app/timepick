import request from 'supertest'
import { testServer } from '../helpers/test-server'
import { generateTestToken } from '../helpers/auth'
import { query, withTransaction } from '../../db'
import { importUsersCsv } from '../../services/user-import.service'

/**
 * Groupes de membres : gestion, rattachement, filtre, CSV et visibilité côté
 * membre. Données persistantes nettoyées par préfixe : les refus d'unicité
 * interrompraient une transaction de test partagée.
 */
describe('Groupes de membres', () => {
  let adminToken: string
  let memberToken: string
  let memberId: string
  let otherId: string

  const as = (token: string) => ({ Authorization: `Bearer ${token}` })
  const base = '/api/admin/member-groups'

  async function createUser(label: string, role = 'user'): Promise<string> {
    const { rows } = await query<{ id: string }>(
      'INSERT INTO users (email, first_name, role) VALUES ($1, $2, $3) RETURNING id',
      [`mgroup-${label}@example.com`, label, role],
    )
    return rows[0].id
  }

  async function createGroup(name: string): Promise<string> {
    const res = await request(testServer()).post(base).set(as(adminToken)).send({ name })
    expect(res.status).toBe(201)
    return res.body.data.id
  }

  const groupsOf = async (userId: string): Promise<string[]> => {
    const res = await request(testServer()).get(`/api/admin/users/${userId}`).set(as(adminToken))
    return res.body.groups.map((g: { name: string }) => g.name)
  }

  const putUser = (userId: string, body: object) =>
    request(testServer()).put(`/api/admin/users/${userId}`).set(as(adminToken)).send(body)

  const clean = async () => {
    await query("DELETE FROM users WHERE email LIKE 'mgroup-%'")
    await query("DELETE FROM member_groups WHERE name ILIKE 'zz %'")
    await query("UPDATE app_config SET value = 'false' WHERE key = 'member_groups_visible'")
  }

  beforeEach(async () => {
    await clean()
    adminToken = generateTestToken(await createUser('admin', 'admin'))
    memberId = await createUser('membre')
    otherId = await createUser('autre')
    memberToken = generateTestToken(memberId)
  })
  afterAll(clean)

  it('refuse un nom déjà pris (casse, accents majuscules et espaces ignorés), vide ou à virgule', async () => {
    await createGroup('ZZ Équipe')
    const taken = await request(testServer()).post(base).set(as(adminToken)).send({ name: '  zz équipe ' })
    expect(taken.status).toBe(409)
    expect(taken.body.error.code).toBe('MEMBER_GROUP_NAME_TAKEN')
    for (const name of ['   ', 'ZZ a, b', 'ZZ a;b', 'Z'.repeat(61)]) {
      const res = await request(testServer()).post(base).set(as(adminToken)).send({ name })
      expect(res.status).toBe(400)
    }
  })

  it('renomme sans changer les rattachements ; un groupe inconnu ou mal formé répond 404', async () => {
    const id = await createGroup('ZZ Info')
    await putUser(memberId, { group_ids: [id] })
    const renamed = await request(testServer()).put(`${base}/${id}`).set(as(adminToken)).send({ name: 'ZZ Informatique' })
    expect(renamed.status).toBe(200)
    expect(await groupsOf(memberId)).toEqual(['ZZ Informatique'])
    for (const unknown of ['pas-un-uuid', '00000000-0000-4000-8000-000000000000']) {
      const res = await request(testServer()).put(`${base}/${unknown}`).set(as(adminToken)).send({ name: 'ZZ X' })
      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('MEMBER_GROUP_NOT_FOUND')
    }
  })

  it('renommage : la casse seule passe, le nom d’un autre groupe est refusé', async () => {
    const id = await createGroup('ZZ info')
    await createGroup('ZZ Pris')
    const rename = (name: string) => request(testServer()).put(`${base}/${id}`).set(as(adminToken)).send({ name })
    expect((await rename('ZZ Info')).status).toBe(200)
    const taken = await rename('zz pris')
    expect(taken.status).toBe(409)
    expect(taken.body.error.code).toBe('MEMBER_GROUP_NAME_TAKEN')
  })

  it.each(['members', 'members/remove'])('%s : un groupe supprimé entre-temps répond 404', async (path) => {
    const res = await request(testServer())
      .post(`${base}/00000000-0000-4000-8000-000000000000/${path}`).set(as(adminToken)).send({ userIds: [memberId] })
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('MEMBER_GROUP_NOT_FOUND')
  })

  it('supprimer un groupe conserve ses membres, supprimer un membre conserve le groupe', async () => {
    const kept = await createGroup('ZZ Gardé')
    const removed = await createGroup('ZZ Supprimé')
    await putUser(memberId, { group_ids: [kept, removed] })
    expect((await request(testServer()).delete(`${base}/${removed}`).set(as(adminToken))).status).toBe(204)
    expect(await groupsOf(memberId)).toEqual(['ZZ Gardé'])

    await query('DELETE FROM users WHERE id = $1', [memberId])
    const list = await request(testServer()).get(base).set(as(adminToken))
    expect(list.body.data.groups).toContainEqual({ id: kept, name: 'ZZ Gardé', memberCount: 0 })
  })

  it('fiche membre : groupes inchangés si absents, vidés par une liste vide, inchangés si un groupe est inconnu', async () => {
    const a = await createGroup('ZZ A')
    const b = await createGroup('ZZ B')
    expect((await putUser(memberId, { group_ids: [a, b, a] })).status).toBe(200)
    await putUser(memberId, { first_name: 'Renommé' })
    expect(await groupsOf(memberId)).toEqual(['ZZ A', 'ZZ B'])

    const unknown = await putUser(memberId, { first_name: 'Perdu', group_ids: ['00000000-0000-4000-8000-000000000000'] })
    expect(unknown.status).toBe(404)
    expect(unknown.body.code).toBe('MEMBER_GROUP_NOT_FOUND')
    expect(await groupsOf(memberId)).toEqual(['ZZ A', 'ZZ B'])
    const { rows } = await query('SELECT first_name FROM users WHERE id = $1', [memberId])
    expect(rows[0].first_name).toBe('Renommé')

    await putUser(memberId, { group_ids: [] })
    expect(await groupsOf(memberId)).toEqual([])
  })

  it('création avec un groupe inconnu : le membre n’est pas créé', async () => {
    const res = await request(testServer()).post('/api/admin/users').set(as(adminToken))
      .send({ email: 'mgroup-nouveau@example.com', first_name: 'N', group_ids: ['00000000-0000-4000-8000-000000000000'] })
    expect(res.status).toBe(404)
    const { rows } = await query("SELECT 1 FROM users WHERE email = 'mgroup-nouveau@example.com'")
    expect(rows).toHaveLength(0)
  })

  it('ajoute et retire en lot sans doublon ni erreur sur un membre supprimé entre-temps', async () => {
    const id = await createGroup('ZZ Lot')
    await putUser(memberId, { group_ids: [id] })
    const gone = '00000000-0000-4000-8000-000000000001'
    const added = await request(testServer()).post(`${base}/${id}/members`).set(as(adminToken))
      .send({ userIds: [memberId, otherId, gone] })
    expect(added.body.data.changed).toBe(1)
    const removed = await request(testServer()).post(`${base}/${id}/members/remove`).set(as(adminToken))
      .send({ userIds: [memberId, otherId] })
    expect(removed.body.data.changed).toBe(2)
  })

  it('filtre la liste et l’export par groupe, ou sans groupe', async () => {
    const id = await createGroup('ZZ Filtre')
    await putUser(memberId, { group_ids: [id] })
    const emails = async (groupId: string) => {
      const res = await request(testServer()).get('/api/admin/users').query({ groupId, search: 'mgroup-' }).set(as(adminToken))
      expect(res.body.pagination.total).toBe(res.body.users.length)
      return res.body.users.map((u: { email: string }) => u.email).sort()
    }
    expect(await emails(id)).toEqual(['mgroup-membre@example.com'])
    expect(await emails('none')).toEqual(['mgroup-admin@example.com', 'mgroup-autre@example.com'])
    expect(await emails('pas-un-uuid')).toEqual([])

    const csv = await request(testServer()).get('/api/admin/users/export').query({ groupId: id }).set(as(adminToken))
    const lines = csv.text.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toMatch(/^mgroup-membre@example\.com;.*;ZZ Filtre$/)
  })

  describe('import CSV', () => {
    const run = (csv: string, dryRun = false) =>
      importUsersCsv(csv, { dryRun, sendInvitation: false, currentUserId: undefined })
    const groupCount = async () =>
      Number((await query<{ n: string }>("SELECT COUNT(*) AS n FROM member_groups WHERE name ILIKE 'zz %'")).rows[0].n)

    it('annonce puis crée les groupes inconnus une seule fois, et réutilise les existants', async () => {
      await createGroup('ZZ Existant')
      const csv = 'email;first_name;groups\n' +
        'mgroup-membre@example.com;;zz existant, ZZ Neuf\n' +
        'mgroup-import@example.com;Import;zz neuf\n'
      const preview = await run(csv, true)
      expect(preview.summary.newGroups).toEqual(['ZZ Neuf'])
      expect(await groupCount()).toBe(1)

      await run(csv)
      expect(await groupCount()).toBe(2)
      expect(await groupsOf(memberId)).toEqual(['ZZ Existant', 'ZZ Neuf'])
    })

    it('colonne absente : inchangés ; cellule vide : vidés', async () => {
      await putUser(memberId, { group_ids: [await createGroup('ZZ Garde')] })
      await run('email;first_name\nmgroup-membre@example.com;M\n')
      expect(await groupsOf(memberId)).toEqual(['ZZ Garde'])
      await run('email;groups\nmgroup-membre@example.com;\n')
      expect(await groupsOf(memberId)).toEqual([])
    })

    it('mêmes groupes, autre ordre ou autre casse : inchangé ; un groupe de plus : mise à jour', async () => {
      await putUser(memberId, { group_ids: [await createGroup('ZZ Un'), await createGroup('ZZ Deux')] })
      const { rows } = await run('email;groupes\nmgroup-membre@example.com;zz un, ZZ Trois\n', true)
      expect(rows[0].changes).toEqual([{ field: 'groups', from: 'ZZ Deux, ZZ Un', to: 'ZZ Trois, ZZ Un' }])
      const actionOf = async (cell: string) => (await run(`email;groupes\nmgroup-membre@example.com;${cell}\n`, true)).rows[0].action
      expect(await actionOf('zz un, ZZ DEUX')).toBe('unchanged')
      expect(await actionOf('ZZ Un, ZZ Deux, ZZ Trois')).toBe('update')
      expect(await actionOf('ZZ Un')).toBe('update')
    })

    it('le nom du fichier exporté dit le groupe filtré', async () => {
      const id = await createGroup('ZZ Fêtes & été')
      const nameFor = async (groupId: string) =>
        (await request(testServer()).get('/api/admin/users/export').query({ groupId }).set(as(adminToken))).headers['content-disposition']
      expect(await nameFor(id)).toMatch(/-membres-zz_fetes_ete\.csv"$/)
      expect(await nameFor('none')).toMatch(/-membres-sans_groupe\.csv"$/)
      expect(await nameFor('inconnu')).toMatch(/-membres\.csv"$/)
    })

    it('l’aperçu nomme les groupes que chaque membre perd', async () => {
      const kept = await createGroup('ZZ Garde')
      const lost = await createGroup('ZZ Perdu')
      await putUser(memberId, { group_ids: [kept, lost] })
      await putUser(otherId, { group_ids: [kept] })
      const { rows } = await run(
        'email;first_name;groups\nmgroup-membre@example.com;;zz garde, ZZ Neuf\nmgroup-autre@example.com;;ZZ Garde\nmgroup-import@example.com;I;ZZ Garde\n',
        true,
      )
      expect(rows.map((r) => r.removedGroups)).toEqual([['ZZ Perdu'], undefined, undefined])
      const vide = await run('email;groups\nmgroup-membre@example.com;\n', true)
      expect(vide.rows[0].removedGroups).toEqual(['ZZ Garde', 'ZZ Perdu'])
      const sansColonne = await run('email;first_name\nmgroup-membre@example.com;M\n', true)
      expect(sansColonne.rows[0].removedGroups).toBeUndefined()
    })

    it.each([
      ['supprimé', 'DELETE FROM member_groups WHERE id = $1'],
      ['renommé', "UPDATE member_groups SET name = 'ZZ Autre' WHERE id = $1"],
    ])('un groupe %s par un autre administrateur pendant l’import est recréé', async (_label, sql) => {
      const id = await createGroup('ZZ Concurrent')
      // L'analyse de l'import voit encore le groupe : l'autre transaction n'est pas validée.
      const { pending } = await withTransaction(async (client) => {
        await client.query(sql, [id])
        const pending = run('email;groups\nmgroup-membre@example.com;ZZ Concurrent\n')
        // Valider seulement une fois l'import réellement bloqué par cette transaction.
        const { rows: [{ pid }] } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        let blocked = false
        while (!blocked) {
          const waiting = await query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])
          blocked = waiting.rows.length > 0
        }
        return { pending }
      })
      expect((await pending).summary.errors).toBe(0)
      expect(await groupsOf(memberId)).toEqual(['ZZ Concurrent'])
    })

    it('une ligne en erreur n’écrit ni membre ni groupe', async () => {
      const res = await run(`email;first_name;groups\nmgroup-import@example.com;I;ZZ Neuf\nmgroup-autre@example.com;A;ZZ ${'x'.repeat(60)}\n`)
      expect(res.summary.errors).toBe(1)
      expect(await groupCount()).toBe(0)
    })
  })

  describe('côté membre', () => {
    const profile = async () =>
      (await request(testServer()).get('/api/me/profile').set(as(memberToken))).body.data

    it('ne renvoie ses groupes que si le réglage est actif', async () => {
      await putUser(memberId, { group_ids: [await createGroup('ZZ Commission')] })
      await putUser(otherId, { group_ids: [await createGroup('ZZ Secret')] })
      expect(await profile()).not.toHaveProperty('groups')

      const on = await request(testServer()).put(`${base}/visibility`).set(as(adminToken)).send({ visibleToMembers: true })
      expect(on.status).toBe(200)
      expect((await profile()).groups.map((g: { name: string }) => g.name)).toEqual(['ZZ Commission'])
    })

    it('ne peut ni modifier ses groupes ni lire la liste', async () => {
      const id = await createGroup('ZZ Interdit')
      await request(testServer()).patch('/api/me/profile').set(as(memberToken)).send({ first_name: 'M', group_ids: [id] })
      expect(await groupsOf(memberId)).toEqual([])
      expect((await request(testServer()).get(base).set(as(memberToken))).status).toBe(403)
    })
  })
})
