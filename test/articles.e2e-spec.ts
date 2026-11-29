import { INestApplication } from '@nestjs/common';
import { ADMIN, api, bearer, createApp, createArticle, createStaff, login, PUB, query } from './helpers';

const ARTICLES = `/api/v1/magazines/${PUB}/articles`;

describe('Articles: write → review → publish (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let editor: string;
  let reviewer: string;
  let imageEditor: string;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, ADMIN.email, ADMIN.password);
    editor = (await createStaff(app, admin, 'Article Writer', { writer: 'member' })).token;
    reviewer = (await createStaff(app, admin, 'Article Reviewer', { reviewer: 'member' })).token;
    imageEditor = (await createStaff(app, admin, 'Article Images', { image: 'member' })).token;
  });
  afterAll(() => app.close());

  it('takes an article from draft to published, hidden from readers until then', async () => {
    const article = await createArticle(app, editor, '2026-12-01');
    expect(article.status).toBe('draft');
    await api(app).get(`${ARTICLES}/2026-12-01`).expect(404);

    const submitted = await api(app).post(`${ARTICLES}/batch-submit`).set(bearer(editor)).send({ ids: [article.id] }).expect(201);
    expect(submitted.body[0].status).toBe('pending_review');

    // Writers cannot review or publish
    await api(app).post(`${ARTICLES}/batch-review`).set(bearer(editor)).send({ ids: [article.id] }).expect(403);
    await api(app).post(`${ARTICLES}/batch-publish`).set(bearer(reviewer)).send({ ids: [article.id] }).expect(403);

    const reviewed = await api(app).post(`${ARTICLES}/batch-review`).set(bearer(reviewer)).send({ ids: [article.id] }).expect(201);
    expect(reviewed.body[0].status).toBe('approved');
    await api(app).get(`${ARTICLES}/2026-12-01`).expect(404);

    const published = await api(app).post(`${ARTICLES}/batch-publish`).set(bearer(admin)).send({ ids: [article.id] }).expect(201);
    expect(published.body[0].status).toBe('published');

    const read = await api(app).get(`${ARTICLES}/2026-12-01`).expect(200);
    expect(read.body.title).toBe('靈修 2026-12-01');
    expect((await api(app).get(`${ARTICLES}/dates`).expect(200)).body).toContain('2026-12-01');

    await api(app).post(`${ARTICLES}/batch-unpublish`).set(bearer(admin)).send({ ids: [article.id] }).expect(201);
    await api(app).get(`${ARTICLES}/2026-12-01`).expect(404);
    expect((await api(app).get(`${ARTICLES}/dates`).expect(200)).body).not.toContain('2026-12-01');
  });

  it('returns blocks in order with the verse text filled in', async () => {
    await createArticle(app, editor, '2026-12-02');
    const res = await api(app).get(`${ARTICLES}/2026-12-02`).set(bearer(editor)).expect(200);
    const blocks = res.body.blocks;
    expect(blocks.map((b: { order: number }) => b.order)).toEqual([1, 2, 3, 4, 5]);
    expect(blocks[0].content.verses.map((v: { text: string }) => v.text)).toEqual(['林前 15:1', '林前 15:2', '林前 15:3']);
    expect(blocks[3]).toMatchObject({ subheading: '背誦經文', content: { displayMode: 'inline' } });
    expect(blocks[3].content.verses).toHaveLength(1);
  });

  it('creates the template blocks once for a new article', async () => {
    const [{ id: templateId }] = await query<{ id: number }>(
      app,
      'SELECT id FROM article_templates WHERE "isDefault" = true LIMIT 1',
    );
    const created = await api(app)
      .post(ARTICLES)
      .set(bearer(editor))
      .send({ date: '2026-12-03', title: '從範本', articleTemplateId: templateId })
      .expect(201);
    const withBlocks = await api(app).post(`${ARTICLES}/${created.body.id}/blocks`).set(bearer(editor)).expect(201);
    expect(withBlocks.body.blocks.map((b: { subheading: string | null }) => b.subheading)).toEqual([
      null,
      '觀察與思想',
      '今日靈修',
      '背誦經文',
      '回應與禱告',
    ]);
    await api(app).post(`${ARTICLES}/${created.body.id}/blocks`).set(bearer(editor)).expect(409);
  });

  it('replaces blocks: keeps those with an id, adds new ones, drops the rest', async () => {
    await createArticle(app, editor, '2026-12-04');
    const before = (await api(app).get(`${ARTICLES}/2026-12-04`).set(bearer(editor)).expect(200)).body.blocks;
    const questions = before.find((b: { type: string }) => b.type === 'questions');

    await api(app)
      .put(`${ARTICLES}/2026-12-04/blocks`)
      .set(bearer(editor))
      .send({
        blocks: [
          { id: questions.id, order: 1, type: 'questions', subheading: '觀察與思想', content: { items: ['改過的題目？'] } },
          { order: 2, type: 'richtext', subheading: '新段落', content: { html: '<p>新的</p>' } },
        ],
      })
      .expect(200);

    const after = (await api(app).get(`${ARTICLES}/2026-12-04`).set(bearer(editor)).expect(200)).body.blocks;
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({ id: questions.id, content: { items: ['改過的題目？'] } });
    expect(after[1]).toMatchObject({ subheading: '新段落' });
  });

  it('lets image editors set cover images, and only them (and managers)', async () => {
    await createArticle(app, editor, '2026-12-05');
    await api(app)
      .patch(`${ARTICLES}/cover-images`)
      .set(bearer(editor))
      .send({ items: [{ date: '2026-12-05', imageUrl: '/uploads/x.jpg' }] })
      .expect(403);
    const res = await api(app)
      .patch(`${ARTICLES}/cover-images`)
      .set(bearer(imageEditor))
      .send({ items: [{ date: '2026-12-05', imageUrl: '/uploads/cover.jpg' }] })
      .expect(200);
    expect(res.body[0].coverImageUrl).toBe('/uploads/cover.jpg');

    await api(app)
      .patch(`${ARTICLES}/cover-images`)
      .set(bearer(imageEditor))
      .send({ items: [{ date: '2026-12-05', imageUrl: null }] })
      .expect(200);
    const read = await api(app).get(`${ARTICLES}/2026-12-05`).set(bearer(editor)).expect(200);
    expect(read.body.coverImageUrl).toBeNull();
  });

  it('keeps image editors and anonymous visitors from writing articles', async () => {
    await api(app).post(ARTICLES).set(bearer(imageEditor)).send({ date: '2026-12-06', title: 'x' }).expect(403);
    await api(app).post(ARTICLES).send({ date: '2026-12-06', title: 'x' }).expect(401);
    await api(app).post(ARTICLES).set(bearer(editor)).send({ date: 'not-a-date', title: 'x' }).expect(400);
  });

  it('filters the staff list by status, and shows readers only what is published', async () => {
    const a = await createArticle(app, editor, '2026-12-07');
    await api(app).post(`${ARTICLES}/batch-submit`).set(bearer(editor)).send({ ids: [a.id] }).expect(201);

    const pending = await api(app).get(`${ARTICLES}?status=pending_review`).set(bearer(editor)).expect(200);
    expect(pending.body.data.map((x: { date: string }) => x.date)).toContain('2026-12-07');
    const drafts = await api(app).get(`${ARTICLES}?status=draft`).set(bearer(editor)).expect(200);
    expect(drafts.body.data.map((x: { date: string }) => x.date)).not.toContain('2026-12-07');

    const anonymous = await api(app).get(ARTICLES).expect(200);
    expect(anonymous.body.data.every((x: { status: string }) => x.status === 'published')).toBe(true);
  });
});
