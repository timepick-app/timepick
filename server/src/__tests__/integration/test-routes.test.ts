import request from 'supertest';
import jwt from 'jsonwebtoken';
import { testServer } from '../helpers/test-server';
import { query } from '../../db';

/**
 * POST /api/test/login — contrat observable de la réponse.
 *
 * Le jeton minté porte `tv` = `users.token_version` : sans cette parité, requireAuth
 * le traiterait comme révoqué (tv absent = 0) dès le premier logout de l'utilisateur.
 *
 * Les routes /api/test sont gardées par ALLOW_TEST_ROUTES=true (en plus de NODE_ENV !==
 * 'production', déjà garanti par la suite Jest) — non posé par défaut dans envSetup.js.
 */
describe('POST /api/test/login', () => {
  const previousAllowTestRoutes = process.env.ALLOW_TEST_ROUTES;

  beforeAll(() => {
    process.env.ALLOW_TEST_ROUTES = 'true';
  });

  afterAll(() => {
    process.env.ALLOW_TEST_ROUTES = previousAllowTestRoutes;
  });

  afterEach(async () => {
    await query("DELETE FROM users WHERE email LIKE 'test-routes-%@test.com'");
  });

  it('renvoie un jeton accepté après un logout antérieur et l’utilisateur en camelCase', async () => {
    const email = `test-routes-${Date.now()}@test.com`;
    const inserted = await query<{ id: string }>(
      `INSERT INTO users (email, first_name, role, token_version) VALUES ($1, $2, 'admin', 3) RETURNING id`,
      [email, 'TestRoutes Admin']
    );

    const res = await request(testServer()).post('/api/test/login').send({ email });

    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.token)).toMatchObject({ tv: 3 });
    expect(res.body.user).toEqual({
      id: inserted.rows[0].id,
      email,
      firstName: 'TestRoutes Admin',
      lastName: null,
      role: 'admin',
    });

    const authed = await request(testServer())
      .get('/api/me/profile')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(authed.status).toBe(200);
  });
});
