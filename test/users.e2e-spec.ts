import { INestApplication } from '@nestjs/common';
import { ADMIN, api, bearer, createApp, createStaff, login, PUB, query } from './helpers';

const USERS = `/api/v1/magazines/${PUB}/users`;

describe('Users / 同工 (e2e)', () => {
  let app: INestApplication;
  let adminToken: string;

  beforeAll(async () => {
    app = await createApp();
    adminToken = await login(app, ADMIN.email, ADMIN.password);
  });
  afterAll(() => app.close());

  it('lists staff without the super admin', async () => {
    await createStaff(app, adminToken, 'Listed Writer', { writer: 'member' });
    const res = await api(app).get(USERS).set(bearer(adminToken)).expect(200);
    const emails = res.body.map((u: { email: string }) => u.email);
    expect(emails).toContain('listed.writer@e2e.test');
    expect(emails).not.toContain(ADMIN.email);
  });

  it('cannot edit or reinvite a super admin, even as a manager', async () => {
    const manager = await createStaff(app, adminToken, 'Pastor Manager', {}, true);
    const [{ id }] = await query<{ id: string }>(app, 'SELECT id FROM users WHERE email = $1', [ADMIN.email]);
    await api(app).patch(`${USERS}/${id}`).set(bearer(manager.token)).send({ name: 'Renamed' }).expect(404);
    await api(app).post(`${USERS}/${id}/invite`).set(bearer(manager.token)).send({}).expect(404);
  });

  it('gives roles by team, and refuses a duplicate email', async () => {
    const res = await api(app)
      .post(USERS)
      .set(bearer(adminToken))
      .send({ name: 'All Teams', email: 'all.teams@e2e.test', teams: { writer: 'member', reviewer: 'member', image: 'lead' } })
      .expect(201);
    expect(res.body.user.roles.sort()).toEqual(['editor', 'image_editor', 'reviewer']);
    expect(res.body.user.status).toBe('invited');

    await api(app)
      .post(USERS)
      .set(bearer(adminToken))
      .send({ name: 'Again', email: 'all.teams@e2e.test', teams: { writer: 'member' } })
      .expect(409);
  });

  it('resends an invitation with a new link (empty JSON body, as the studio sends it)', async () => {
    const first = await api(app)
      .post(USERS)
      .set(bearer(adminToken))
      .send({ name: 'Slow Joiner', email: 'slow.joiner@e2e.test', teams: { image: 'member' } })
      .expect(201);
    const again = await api(app).post(`${USERS}/${first.body.user.id}/invite`).set(bearer(adminToken)).send({}).expect(201);
    expect(again.body.inviteToken).toEqual(expect.any(String));
    await api(app).get(`/api/v1/auth/invite/${again.body.inviteToken}`).expect(200);
  });

  it('lets a team lead manage only their own team', async () => {
    const lead = await createStaff(app, adminToken, 'Writer Lead', { writer: 'lead' });
    const member = await createStaff(app, adminToken, 'Image Member', { image: 'member' });

    // Adding someone to the lead's own team is allowed
    await api(app)
      .patch(`${USERS}/${member.id}`)
      .set(bearer(lead.token))
      .send({ teams: { image: 'member', writer: 'member' } })
      .expect(200);
    // Other teams, making leads, admins or disabling are not
    await api(app)
      .patch(`${USERS}/${member.id}`)
      .set(bearer(lead.token))
      .send({ teams: { image: null, writer: 'member' } })
      .expect(403);
    await api(app)
      .patch(`${USERS}/${member.id}`)
      .set(bearer(lead.token))
      .send({ teams: { image: 'member', writer: 'lead' } })
      .expect(403);
    await api(app).patch(`${USERS}/${member.id}`).set(bearer(lead.token)).send({ admin: true }).expect(403);
    await api(app).patch(`${USERS}/${member.id}`).set(bearer(lead.token)).send({ status: 'disabled' }).expect(403);
  });

  it('keeps plain members out of 同工', async () => {
    const member = await createStaff(app, adminToken, 'Plain Reviewer', { reviewer: 'member' });
    await api(app).get(USERS).set(bearer(member.token)).expect(403);
    await api(app)
      .post(USERS)
      .set(bearer(member.token))
      .send({ name: 'X', email: 'x@e2e.test', teams: { reviewer: 'member' } })
      .expect(403);
  });

  it('does not let a manager disable or demote themselves', async () => {
    const manager = await createStaff(app, adminToken, 'Self Manager', {}, true);
    await api(app).patch(`${USERS}/${manager.id}`).set(bearer(manager.token)).send({ status: 'disabled' }).expect(400);
    await api(app).patch(`${USERS}/${manager.id}`).set(bearer(manager.token)).send({ admin: false }).expect(400);
  });

  it('re-enabling a disabled account lets it sign in again', async () => {
    const staff = await createStaff(app, adminToken, 'Returning Editor', { writer: 'member' });
    await api(app).patch(`${USERS}/${staff.id}`).set(bearer(adminToken)).send({ status: 'disabled' }).expect(200);
    await api(app).get('/api/v1/auth/me').set(bearer(staff.token)).expect((res) => {
      // An old token of a disabled account no longer works
      expect([401, 403]).toContain(res.status);
    });
    await api(app).patch(`${USERS}/${staff.id}`).set(bearer(adminToken)).send({ status: 'active' }).expect(200);
    await login(app, staff.email, 'e2e-password');
  });
});
