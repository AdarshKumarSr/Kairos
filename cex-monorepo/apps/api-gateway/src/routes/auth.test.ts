import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors/app-error.js';
import { AuthService } from '../services/auth-service.js';
import { authRoutes } from './auth.js';

describe('Auth Routes CSRF Validation (CB-2)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    vi.spyOn(AuthService.prototype, 'rotate').mockResolvedValue({
      userId: 'user-123',
      role: 'USER',
      refreshToken: 'new-refresh-token',
      csrfToken: 'new-csrf-token',
    });
    vi.spyOn(AuthService.prototype, 'signOut').mockResolvedValue(undefined);

    app = Fastify({ logger: false });
    app.decorate('gatewayConfig', {
      NODE_ENV: 'test',
      ACCESS_TOKEN_TTL: '15m',
      JWT_ACCESS_SECRET: 'test-jwt-access-secret-minimum-32-chars-long',
    } as FastifyInstance['gatewayConfig']);
    app.decorate('prisma', {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-123',
          email: 'user@example.com',
          role: 'USER',
          kycLevel: 0,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
      },
    } as unknown as FastifyInstance['prisma']);

    await app.register(cookie);
    await app.register(jwt, { secret: 'test-jwt-access-secret-minimum-32-chars-long' });

    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
      }
      return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Internal error' } });
    });

    await app.register(authRoutes, { prefix: '/api/v1/auth' });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  describe('POST /api/v1/auth/refresh', () => {
    it('rejects when both csrfToken cookie and x-csrf-token header are missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        cookies: { refreshToken: 'rt-123' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('rejects when csrfToken cookie is missing even if x-csrf-token header is present', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        cookies: { refreshToken: 'rt-123' },
        headers: { 'x-csrf-token': 'csrf-abc' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('rejects when x-csrf-token header is missing even if csrfToken cookie is present', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('rejects when csrfToken cookie and x-csrf-token header do not match', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
        headers: { 'x-csrf-token': 'csrf-xyz' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('rejects when x-csrf-token matches refreshToken cookie instead of csrfToken cookie', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
        headers: { 'x-csrf-token': 'rt-123' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('succeeds when csrfToken cookie and x-csrf-token header match', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
        headers: { 'x-csrf-token': 'csrf-abc' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.accessToken).toBeTruthy();
      expect(body.csrfToken).toBe('new-csrf-token');
      expect(body.user.id).toBe('user-123');
    });
  });

  describe('POST /api/v1/auth/signout', () => {
    it('rejects when csrfToken cookie is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signout',
        cookies: { refreshToken: 'rt-123' },
        headers: { 'x-csrf-token': 'csrf-abc' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('rejects when x-csrf-token header is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signout',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('rejects when csrfToken cookie and x-csrf-token header mismatch', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signout',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
        headers: { 'x-csrf-token': 'different-length-token' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CSRF_INVALID');
    });

    it('succeeds with 204 when csrfToken cookie and x-csrf-token header match', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/signout',
        cookies: { refreshToken: 'rt-123', csrfToken: 'csrf-abc' },
        headers: { 'x-csrf-token': 'csrf-abc' },
      });
      expect(res.statusCode).toBe(204);
    });
  });
});
