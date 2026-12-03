import { INestApplication } from '@nestjs/common';
import { ADMIN, api, bearer, createApp, createStaff, login, PUB } from './helpers';

// A 1×1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('Uploads, publication settings and Bible lookup (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let imageEditor: string;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, ADMIN.email, ADMIN.password);
    imageEditor = (await createStaff(app, admin, 'Upload Images', { image: 'member' })).token;
  });
  afterAll(() => app.close());

  it('stores an uploaded image and serves it back from /uploads', async () => {
    const res = await api(app)
      .post('/api/v1/uploads/images')
      .set(bearer(imageEditor))
      .attach('file', PNG, { filename: 'cover.png', contentType: 'image/png' })
      .expect(201);
    expect(res.body.url).toMatch(/^\/uploads\/[\w-]+\.png$/);

    const served = await api(app).get(res.body.url).expect(200);
    expect(served.headers['content-type']).toMatch(/image\/png/);
  });

  it('refuses files that are not images, and anonymous uploads', async () => {
    await api(app)
      .post('/api/v1/uploads/images')
      .set(bearer(imageEditor))
      .attach('file', Buffer.from('hello'), { filename: 'note.txt', contentType: 'text/plain' })
      .expect(400);
    await api(app)
      .post('/api/v1/uploads/images')
      .attach('file', PNG, { filename: 'cover.png', contentType: 'image/png' })
      .expect(401);
  });

  it('lets managers edit the about page, and everyone read it', async () => {
    await api(app).patch(`/api/v1/publications/${PUB}`).set(bearer(imageEditor)).send({ about: '<p>x</p>' }).expect(403);
    await api(app).patch(`/api/v1/publications/${PUB}`).set(bearer(admin)).send({ about: '<p>關於我們</p>' }).expect(200);
    const res = await api(app).get(`/api/v1/publications/${PUB}`).expect(200);
    expect(res.body).toMatchObject({ uid: PUB, name: 'Bible On Air', about: '<p>關於我們</p>' });
  });

  it('parses several passages and returns their verses, caching them', async () => {
    const res = await api(app).get('/api/v1/bible/verses').query({ ref: '路4:16-18；賽61:1' }).expect(200);
    expect(res.body.verses.map((v: { text: string }) => v.text)).toEqual(['路 4:16', '路 4:17', '路 4:18', '賽 61:1']);
    await api(app).get('/api/v1/bible/verses').query({ ref: '不是經文' }).expect(400);
    await api(app).get('/api/v1/bible/verses').expect(400);
  });

  it('lists the 66 books', async () => {
    const res = await api(app).get('/api/v1/bible/books').expect(200);
    expect(res.body).toHaveLength(66);
  });
});
