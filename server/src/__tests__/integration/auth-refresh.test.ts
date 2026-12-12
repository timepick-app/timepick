import request from 'supertest';
import jwt from 'jsonwebtoken';
import { testServer } from '../helpers/test-server';
import pool from '../../db/pool'
import { sessionClaims } from '../helpers/auth';
import { generateMagicLink, SESSION_MAX_AGE } from '../../services/auth.service';

const JWT_SECRET = process.env.JWT_SECRET || 'test_secret_for_testing';

// Helper to create a test user
const createTestUser = async (overrides: { email?: string; first_name?: string; role?: string } = {}) => {
  const timestamp = Date.now();
  const email = overrides.email || `test-refresh-${timestamp}@test.com`;
  const firstName = overrides.first_name || `Test User ${timestamp}`;
  const result = await pool.query(
    `INSERT INTO users (email, first_name, role)
     VALUES ($1, $2, $3)
     RETURNING id, email, first_name, role`,
    [email, firstName, overrides.role || 'admin']
  );
  return result.rows[0];
};

// Helper pour créer un token JWT de session valide
const createSessionToken = (userId: string, role: string, iat?: number, sat?: number) => {
  const payload: { userId: string; role: string; iat?: number; kind: 'session'; sat: number } = { ...sessionClaims(), userId, role };
  if (iat !== undefined) {
    payload.iat = iat;
  }
  if (sat !== undefined) {
    payload.sat = sat;
  }
  // 2 heures par défaut
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '2h' });
};

// Helper pour créer un token expiré
const createExpiredToken = (userId: string, role: string) => {
  const payload = { ...sessionClaims(), userId, role };
  const exp = Math.floor(Date.now() / 1000) - 3600; // Expiré il y a 1 heure
  return jwt.sign({ ...payload, exp }, JWT_SECRET);
};

describe('POST /api/auth/refresh - Session Refresh', () => {
  afterAll(async () => {
    // Clean up test data
    await pool.query("DELETE FROM users WHERE email LIKE 'test-refresh-%@test.com'");
    // Restore default session_ttl
    await pool.query("INSERT INTO app_config (key, value) VALUES ('session_ttl', '7200') ON CONFLICT (key) DO UPDATE SET value = '7200'");
    await pool.query("DELETE FROM app_config WHERE key = 'member_session_ttl'");
  });

  afterEach(async () => {
    // Clean up created test users
    await pool.query("DELETE FROM users WHERE email LIKE 'test-refresh-%@test.com'");
    // Reset app_config to default after each test that modifies it
    await pool.query("INSERT INTO app_config (key, value) VALUES ('session_ttl', '7200') ON CONFLICT (key) DO UPDATE SET value = '7200'");
    await pool.query("DELETE FROM app_config WHERE key = 'member_session_ttl'");
  });

  describe('Authentication', () => {
    it('retourne 401 si pas de header Authorization', async () => {
      const res = await request(testServer())
        .post('/api/auth/refresh')
        .send();

      expect(res.status).toBe(401);
      expect(res.body.error).toBeDefined();
    });

    it('retourne 401 si token est invalide', async () => {
      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', 'Bearer invalid-token');

      expect(res.status).toBe(401);
    });

    it('retourne 401 si token est expiré', async () => {
      const user = await createTestUser();
      const expiredToken = createExpiredToken(user.id, user.role);

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${expiredToken}`);

      expect(res.status).toBe(401);
      // Le middleware requireAuth retourne une string pour le token expiré
      expect(res.body.error || res.text).toBeDefined();
    });
  });

  describe('Refresh réussi', () => {
    it('retourne 200 avec un nouveau token', async () => {
      const user = await createTestUser({ role: 'admin' });
      // Créer un token avec un iat dans le passé pour simuler une session existante
      const pastIat = Math.floor(Date.now() / 1000) - 3600; // Il y a 1 heure
      const sessionToken = createSessionToken(user.id, user.role, pastIat);

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveProperty('token');
      expect(res.body.data).toHaveProperty('expiresAt');
      // Le nouveau token doit être différent de l'ancien
      expect(res.body.data.token).not.toBe(sessionToken);
    });

    it('le nouveau token a une expiration étendue', async () => {
      const user = await createTestUser();
      // Créer un token avec un iat dans le passé pour simuler une session existante
      const pastIat = Math.floor(Date.now() / 1000) - 3600; // Il y a 1 heure
      const sessionToken = createSessionToken(user.id, user.role, pastIat);

      // Décoder l'ancien token pour obtenir son expiration
      const oldDecoded = jwt.decode(sessionToken) as { exp: number };

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.status).toBe(200);

      const newDecoded = jwt.decode(res.body.data.token) as { exp: number };
      // Le nouveau token doit expirer PLUS TARD que l'ancien
      expect(newDecoded.exp).toBeGreaterThan(oldDecoded.exp);

      // expiresAt dans la réponse doit correspondre au token
      expect(res.body.data.expiresAt).toBe(newDecoded.exp);
    });

    it('utilise le sessionTTL configuré pour le nouveau token', async () => {
      const user = await createTestUser();

      // Configurer un sessionTTL de 1 heure (3600 secondes)
      await pool.query(
        `INSERT INTO app_config (key, value) VALUES ('session_ttl', '3600')
         ON CONFLICT (key) DO UPDATE SET value = '3600'`
      );

      const sessionToken = createSessionToken(user.id, user.role);

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.status).toBe(200);

      const newDecoded = jwt.decode(res.body.data.token) as { exp: number };
      const expectedExp = Math.floor(Date.now() / 1000) + 3600;
      // Tolérance de 5 secondes pour le temps d'exécution
      expect(newDecoded.exp).toBeGreaterThanOrEqual(expectedExp - 2);
      expect(newDecoded.exp).toBeLessThanOrEqual(expectedExp + 5);
    });

    it('fonctionne pour les utilisateurs de rôle user (membre)', async () => {
      const user = await createTestUser({ role: 'user' });
      const sessionToken = createSessionToken(user.id, user.role);

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveProperty('token');
    });

    it('retourne 401 si l\'utilisateur a été supprimé', async () => {
      const user = await createTestUser();
      const sessionToken = createSessionToken(user.id, user.role);

      // Supprimer l'utilisateur
      await pool.query('DELETE FROM users WHERE id = $1', [user.id]);

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.status).toBe(401);
      // Le middleware vérifie l'existence de l'utilisateur et retourne 401
      // Le message peut venir du middleware ou du controller
      expect(res.body.error || res.text).toBeDefined();
    });
  });

  describe('Structure de réponse', () => {
    it('retourne token et expiresAt au format camelCase', async () => {
      const user = await createTestUser();
      const sessionToken = createSessionToken(user.id, user.role);

      const res = await request(testServer())
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(res.body).toHaveProperty('data');
      expect(res.body.data).toHaveProperty('token');
      expect(res.body.data).toHaveProperty('expiresAt');
      expect(typeof res.body.data.token).toBe('string');
      expect(typeof res.body.data.expiresAt).toBe('number');
    });
  });

  // AD-9 : durée par rôle, sat recopié, plafond de 90 jours, seul un jeton de session.
  describe('Session membre longue (AD-9)', () => {
    const now = () => Math.floor(Date.now() / 1000);
    const refresh = (token: string) =>
      request(testServer()).post('/api/auth/refresh').set('Authorization', `Bearer ${token}`);

    it('membre : durée member_session_ttl, renvoyée en sessionTTL, sat recopié', async () => {
      await pool.query(
        `INSERT INTO app_config (key, value) VALUES ('member_session_ttl', '1209600')
         ON CONFLICT (key) DO UPDATE SET value = '1209600'`
      );
      const user = await createTestUser({ role: 'user' });
      const sat = now() - 5 * 86400;
      const res = await refresh(createSessionToken(user.id, 'user', undefined, sat));

      expect(res.status).toBe(200);
      expect(res.body.data.sessionTTL).toBe(1209600);
      const decoded = jwt.decode(res.body.data.token) as { exp: number; iat: number; sat: number; kind: string };
      expect(decoded.kind).toBe('session');
      expect(decoded.sat).toBe(sat);
      expect(decoded.exp - decoded.iat).toBe(1209600);
      expect(res.body.data.expiresAt).toBe(decoded.exp);
    });

    it('administrateur : durée session_ttl, pas la durée membre', async () => {
      const user = await createTestUser({ role: 'admin' });
      const res = await refresh(createSessionToken(user.id, 'admin'));
      expect(res.status).toBe(200);
      expect(res.body.data.sessionTTL).toBe(7200);
    });

    it('rôle changé en base sans révocation : le rôle est relu au renouvellement, durée administrateur', async () => {
      const user = await createTestUser({ role: 'user' });
      const token = createSessionToken(user.id, 'user');
      await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]);
      const res = await refresh(token);
      expect(res.status).toBe(200);
      expect(res.body.data.sessionTTL).toBe(7200);
    });

    it('promotion réelle (rôle + token_version + 1) ⇒ renouvellement du jeton membre refusé (401)', async () => {
      const user = await createTestUser({ role: 'user' });
      const token = createSessionToken(user.id, 'user');
      await pool.query(`UPDATE users SET role = 'admin', token_version = token_version + 1 WHERE id = $1`, [user.id]);
      const res = await refresh(token);
      expect(res.status).toBe(401);
    });

    it('au-delà de 90 jours après sat ⇒ 401, même jeton encore valable', async () => {
      const user = await createTestUser({ role: 'user' });
      const res = await refresh(createSessionToken(user.id, 'user', undefined, now() - SESSION_MAX_AGE - 1));
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('SESSION_INVALID');
    });

    it('à 89 jours : le jeton émis expire au plafond sat + 90 jours', async () => {
      const user = await createTestUser({ role: 'user' });
      const sat = now() - 89 * 86400;
      const res = await refresh(createSessionToken(user.id, 'user', undefined, sat));
      expect(res.status).toBe(200);
      const decoded = jwt.decode(res.body.data.token) as { exp: number };
      expect(decoded.exp).toBe(sat + SESSION_MAX_AGE);
      expect(res.body.data.sessionTTL).toBeLessThanOrEqual(86400);
    });

    it('lien magique présenté en Bearer ⇒ 401', async () => {
      const user = await createTestUser({ role: 'user' });
      const { link } = await generateMagicLink({ userId: user.id, ttl: 3600 });
      const res = await refresh(new URL(link).searchParams.get('token')!);
      expect(res.status).toBe(401);
    });

    it('jeton signé sans kind ⇒ 401', async () => {
      const user = await createTestUser({ role: 'user' });
      const token = jwt.sign({ userId: user.id, role: 'user', sat: now() }, JWT_SECRET, { expiresIn: '1h' });
      const res = await refresh(token);
      expect(res.status).toBe(401);
    });
  });
});
