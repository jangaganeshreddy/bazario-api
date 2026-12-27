import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';

describe('Auth & Health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /health → ok', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe(true);
  });

  it('rejects invalid registration payload', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'x' })
      .expect(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('registers, logs in, reads profile, refreshes', async () => {
    const creds = { email: 'buyer@test.com', password: 'secret12345' };

    const reg = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send(creds)
      .expect(201);
    expect(reg.body.user.email).toBe('buyer@test.com');
    expect(reg.body.user.role).toBe('BUYER');
    expect(reg.body.tokens.accessToken).toBeTruthy();

    // Duplicate email → 409
    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send(creds)
      .expect(409);

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send(creds)
      .expect(200);
    const access = login.body.tokens.accessToken as string;
    const refresh = login.body.tokens.refreshToken as string;

    // Wrong password → 401
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ ...creds, password: 'wrongpass123' })
      .expect(401);

    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${access}`)
      .expect(200);
    expect(me.body.email).toBe('buyer@test.com');

    // No token → 401
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);

    const refreshed = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken: refresh })
      .expect(200);
    expect(refreshed.body.tokens.accessToken).toBeTruthy();
  });
});
