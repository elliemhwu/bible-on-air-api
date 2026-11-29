import { INestApplication } from '@nestjs/common';
import { ADMIN, api, bearer, createApp, createArticle, createStaff, login, PUB } from './helpers';

const BASE = `/api/v1/magazines/${PUB}`;
const WEEK = '2026-11-30'; // a Monday
const days = (refs: string[]) => refs.map((ref) => ({ ref }));

describe('Planning, assignments, notes and comments (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let writer: { id: string; token: string };
  let writer2: { id: string; token: string };
  let writerLead: { id: string; token: string };
  let reviewer: { id: string; token: string };

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, ADMIN.email, ADMIN.password);
    writer = await createStaff(app, admin, 'Plan Writer', { writer: 'member' });
    writer2 = await createStaff(app, admin, 'Plan Writer Two', { writer: 'member' });
    writerLead = await createStaff(app, admin, 'Plan Writer Lead', { writer: 'lead' });
    reviewer = await createStaff(app, admin, 'Plan Reviewer', { reviewer: 'member' });
  });
  afterAll(() => app.close());

  it('saves a week plan (manager only) and keeps the note when it is left out', async () => {
    const plan = {
      sundayTheme: '馬槽的嬰孩',
      sundayPassage: '路2:1-20',
      note: '聖誕主日',
      days: days(['路1:1-25', '路1:26-38', '路1:39-56', '路1:57-80', '路2:1-7', '路2:8-20']),
    };
    await api(app).put(`${BASE}/plans/${WEEK}`).set(bearer(writer.token)).send(plan).expect(403);
    await api(app).put(`${BASE}/plans/${WEEK}`).set(bearer(admin)).send(plan).expect(200);
    await api(app)
      .put(`${BASE}/plans/${WEEK}`)
      .set(bearer(admin))
      .send({ ...plan, note: undefined, sundayTheme: '新主題' })
      .expect(200);

    const res = await api(app).get(`${BASE}/plans?from=2026-11-01&to=2026-12-31`).set(bearer(writer.token)).expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ weekStart: WEEK, sundayTheme: '新主題', note: '聖誕主日' });
    expect(res.body[0].days[0]).toEqual({ ref: '路1:1-25' });

    await api(app)
      .put(`${BASE}/plans/${WEEK}`)
      .set(bearer(admin))
      .send({ ...plan, days: days(['a', 'b']) })
      .expect(400);
  });

  it('puts new team members at the end of the rota', async () => {
    const res = await api(app).get(`${BASE}/rosters`).set(bearer(admin)).expect(200);
    const writers = res.body.find((r: { team: string }) => r.team === 'writer').members.map((m: { id: string }) => m.id);
    expect(writers).toEqual([writer.id, writer2.id, writerLead.id]);
  });

  it('lets a team lead reorder and assign only their own team', async () => {
    await api(app)
      .put(`${BASE}/rosters/writer`)
      .set(bearer(writerLead.token))
      .send({ userIds: [writer2.id, writer.id] })
      .expect(200);
    await api(app).put(`${BASE}/rosters/reviewer`).set(bearer(writerLead.token)).send({ userIds: [] }).expect(403);
    await api(app).put(`${BASE}/rosters/writer`).set(bearer(writer.token)).send({ userIds: [] }).expect(403);

    const saved = await api(app)
      .put(`${BASE}/assignments`)
      .set(bearer(writerLead.token))
      .send({
        items: [
          { date: '2026-11-30', team: 'writer', userId: writer.id },
          { date: '2026-12-01', team: 'writer', userId: writer2.id },
        ],
      })
      .expect(200);
    expect(saved.body.map((a: { userName: string }) => a.userName)).toEqual(['Plan Writer', 'Plan Writer Two']);

    await api(app)
      .put(`${BASE}/assignments`)
      .set(bearer(writerLead.token))
      .send({ items: [{ date: '2026-11-30', team: 'reviewer', userId: reviewer.id }] })
      .expect(403);
  });

  it('finds one person’s assignments, and clears a day with null', async () => {
    const mine = await api(app)
      .get(`${BASE}/assignments?from=2026-11-30&to=2026-12-06&userId=${writer.id}`)
      .set(bearer(writer.token))
      .expect(200);
    expect(mine.body).toEqual([expect.objectContaining({ date: '2026-11-30', team: 'writer', userId: writer.id })]);

    await api(app)
      .put(`${BASE}/assignments`)
      .set(bearer(admin))
      .send({ items: [{ date: '2026-11-30', team: 'writer', userId: null }] })
      .expect(200);
    const after = await api(app).get(`${BASE}/assignments?from=2026-11-30&to=2026-11-30`).set(bearer(admin)).expect(200);
    expect(after.body).toEqual([]);
  });

  it('keeps reading notes private to their writer', async () => {
    const note = await api(app)
      .post(`${BASE}/notes/2026-11-30`)
      .set(bearer(writer.token))
      .send({ tag: 'heading', verses: [1, 2], text: '  第一段  ' })
      .expect(201);
    expect(note.body).toMatchObject({ tag: 'heading', verses: [1, 2], text: '第一段' });

    expect((await api(app).get(`${BASE}/notes/2026-11-30`).set(bearer(writer2.token)).expect(200)).body).toEqual([]);
    await api(app)
      .patch(`${BASE}/notes/2026-11-30/${note.body.id}`)
      .set(bearer(writer2.token))
      .send({ text: '不是我的' })
      .expect(403);

    await api(app)
      .patch(`${BASE}/notes/2026-11-30/${note.body.id}`)
      .set(bearer(writer.token))
      .send({ text: '改過' })
      .expect(200);
    const mine = await api(app).get(`${BASE}/notes/2026-11-30`).set(bearer(writer.token)).expect(200);
    expect(mine.body.map((n: { text: string }) => n.text)).toEqual(['改過']);

    await api(app).delete(`${BASE}/notes/2026-11-30/${note.body.id}`).set(bearer(writer.token)).expect(204);
    expect((await api(app).get(`${BASE}/notes/2026-11-30`).set(bearer(writer.token)).expect(200)).body).toEqual([]);
  });

  it('threads comments on an article with their authors', async () => {
    const article = await createArticle(app, writer.token, '2026-11-30');
    await api(app)
      .post(`${BASE}/articles/${article.id}/comments`)
      .set(bearer(reviewer.token))
      .send({ text: '第二段可以再短一點' })
      .expect(201);
    const res = await api(app)
      .post(`${BASE}/articles/${article.id}/comments`)
      .set(bearer(writer.token))
      .send({ text: '好，已改' })
      .expect(201);
    expect(res.body.map((c: { authorName: string; text: string }) => [c.authorName, c.text])).toEqual([
      ['Plan Reviewer', '第二段可以再短一點'],
      ['Plan Writer', '好，已改'],
    ]);
  });

  it('needs a signed-in staff member for every planning route', async () => {
    await api(app).get(`${BASE}/plans?from=2026-11-01&to=2026-12-31`).expect(401);
    await api(app).get(`${BASE}/rosters`).expect(401);
  });
});
