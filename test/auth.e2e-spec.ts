import { INestApplication } from '@nestjs/common';
import { ADMIN, api, bearer, createApp, createStaff, login, PASSWORD, PUB, query } from './helpers';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let adminToken: string;

  beforeAll(async () => {
    app = await createApp();
    adminToken = await login(app, ADMIN.email, ADMIN.password);
  });
  afterAll(() => app.close());

  it('signs the seeded admin in and returns who they are', async () => {
    const res = await api(app).post('/api/v1/auth/login').send(ADMIN).expect(201);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ email: ADMIN.email, roles: expect.arrayContaining(['super_admin', 'manager']) });
  });

  it('rejects a wrong password or an unknown email with 401', async () => {
    await api(app).post('/api/v1/auth/login').send({ email: ADMIN.email, password: 'wrong-password' }).expect(401);
    await api(app).post('/api/v1/auth/login').send({ email: 'nobody@e2e.test', password: 'whatever1' }).expect(401);
  });

  it('tells a disabled account why it cannot sign in, but only with the right password', async () => {
    const staff = await createStaff(app, adminToken, 'Disabled Writer', { writer: 'member' });
    await api(app)
      .patch(`/api/v1/magazines/${PUB}/users/${staff.id}`)
      .set(bearer(adminToken))
      .send({ status: 'disabled' })
      .expect(200);

    const res = await api(app).post('/api/v1/auth/login').send({ email: staff.email, password: PASSWORD }).expect(403);
    expect(res.body.code).toBe('ACCOUNT_DISABLED');
    await api(app).post('/api/v1/auth/login').send({ email: staff.email, password: 'wrong-password' }).expect(401);
  });

  it('accepts an invitation once: greets the person, sets the password, signs them in', async () => {
    const invited = await api(app)
      .post(`/api/v1/magazines/${PUB}/users`)
      .set(bearer(adminToken))
      .send({ name: 'New Reviewer', email: 'new.reviewer@e2e.test', teams: { reviewer: 'member' } })
      .expect(201);
    const token = invited.body.inviteToken;
    expect(token).toEqual(expect.any(String));

    const info = await api(app).get(`/api/v1/auth/invite/${token}`).expect(200);
    expect(info.body).toEqual({ name: 'New Reviewer', email: 'new.reviewer@e2e.test' });

    await api(app).post(`/api/v1/auth/invite/${token}`).send({ password: 'short' }).expect(400);
    const accepted = await api(app).post(`/api/v1/auth/invite/${token}`).send({ password: PASSWORD }).expect(201);
    expect(accepted.body.user.roles).toEqual(['reviewer']);

    await api(app).get(`/api/v1/auth/invite/${token}`).expect(404);
    await login(app, 'new.reviewer@e2e.test', PASSWORD);
  });

  it('resets a forgotten password through the emailed token', async () => {
    const staff = await createStaff(app, adminToken, 'Forgetful Editor', { writer: 'member' });
    await api(app).post('/api/v1/auth/forgot-password').send({ email: staff.email }).expect(204);
    // Unknown addresses look the same from outside
    await api(app).post('/api/v1/auth/forgot-password').send({ email: 'nobody@e2e.test' }).expect(204);

    const [{ resetToken: reset_token }] = await query<{ resetToken: string }>(
      app,
      'SELECT "resetToken" FROM users WHERE email = $1',
      [staff.email],
    );
    await api(app).get(`/api/v1/auth/reset/${reset_token}`).expect(200);
    await api(app).post(`/api/v1/auth/reset/${reset_token}`).send({ password: 'brand-new-pass' }).expect(201);

    await api(app).post('/api/v1/auth/login').send({ email: staff.email, password: PASSWORD }).expect(401);
    await login(app, staff.email, 'brand-new-pass');
    // The link works only once
    await api(app).post(`/api/v1/auth/reset/${reset_token}`).send({ password: 'another-pass' }).expect(404);
  });

  it('lets someone rename themselves and change their password', async () => {
    const staff = await createStaff(app, adminToken, 'Profile Owner', { image: 'member' });

    const me = await api(app).get('/api/v1/auth/me').set(bearer(staff.token)).expect(200);
    expect(me.body).toMatchObject({ name: 'Profile Owner', roles: ['image_editor'] });

    const renamed = await api(app).patch('/api/v1/auth/me').set(bearer(staff.token)).send({ name: '新名字' }).expect(200);
    expect(renamed.body.name).toBe('新名字');

    await api(app)
      .post('/api/v1/auth/me/password')
      .set(bearer(staff.token))
      .send({ currentPassword: 'wrong-password', password: 'changed-pass' })
      .expect(400);
    await api(app)
      .post('/api/v1/auth/me/password')
      .set(bearer(staff.token))
      .send({ currentPassword: PASSWORD, password: 'changed-pass' })
      .expect(204);
    await login(app, staff.email, 'changed-pass');
  });

  it('requires a token for /auth/me', async () => {
    await api(app).get('/api/v1/auth/me').expect(401);
  });
});
