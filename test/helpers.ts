import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { Verse, VerseRange } from '../src/bible/bible.types';
import { BibleFhlProvider } from '../src/bible/providers/bible-fhl.provider';
import { seedDatabase } from '../src/database/seeds/seed';
import { expandVerseRange } from '../src/bible/utils/bible-books.utils';

export const PUB = 'bible-on-air';
export const ADMIN = { email: process.env.ADMIN_EMAIL!, password: process.env.ADMIN_PASSWORD! };
export const PASSWORD = 'e2e-password';

/** Verses without the network: "<book> <chapter>:<verse>" as the text */
export class FakeBibleProvider {
  readonly version = 'unv';
  async getVerses(range: VerseRange): Promise<Verse[]> {
    return expandVerseRange(range).map((r) => ({
      abbrZh: r.abbrZh,
      chapter: r.chapter,
      verse: r.verse,
      text: `${r.abbrZh} ${r.chapter}:${r.verse}`,
      version: this.version,
    }));
  }
}

function connection(database: string) {
  return new Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || 'password',
    database,
  });
}

/** Creates the e2e database if needed and empties it */
async function resetDatabase() {
  const name = process.env.DB_DATABASE!;
  if (!/^boa_e2e\w*$/.test(name)) throw new Error(`Refusing to wipe "${name}": e2e databases are named boa_e2e…`);
  const admin = connection('postgres');
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!rowCount) await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();

  const db = connection(name);
  await db.connect();
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.end();
}

/** A fresh, migrated and seeded API, as the server would run it */
export async function createApp(): Promise<INestApplication> {
  await resetDatabase();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(BibleFhlProvider)
    .useClass(FakeBibleProvider)
    .compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
  await app.init();
  await seedDatabase(app.get(DataSource));
  return app;
}

export const api = (app: INestApplication) => request(app.getHttpServer());

export async function login(app: INestApplication, email: string, password: string): Promise<string> {
  const res = await api(app).post('/api/v1/auth/login').send({ email, password }).expect(201);
  return res.body.accessToken;
}

export type Teams = Partial<Record<'writer' | 'reviewer' | 'image', 'member' | 'lead'>>;

/** Invites someone as the admin and accepts the invitation; returns their id and token */
export async function createStaff(
  app: INestApplication,
  adminToken: string,
  name: string,
  teams: Teams,
  admin = false,
): Promise<{ id: string; email: string; token: string }> {
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}@e2e.test`;
  const invited = await api(app)
    .post(`/api/v1/magazines/${PUB}/users`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name, email, admin, teams })
    .expect(201);
  const accepted = await api(app)
    .post(`/api/v1/auth/invite/${invited.body.inviteToken}`)
    .send({ password: PASSWORD })
    .expect(201);
  return { id: invited.body.user.id, email, token: accepted.body.accessToken };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Direct database access, for what the API only sends by email (reset links) */
export async function query<T>(app: INestApplication, sql: string, params: unknown[] = []): Promise<T[]> {
  return app.get(DataSource).query(sql, params);
}

/** The blocks of a daily devotional, as the editor fills them in */
export function dailyBlocks(memoryVerse = 10) {
  return [
    { order: 1, type: 'verse', content: { ranges: [{ abbrZh: '林前', chapterStart: 15, verseStart: 1, verseEnd: 3 }] } },
    { order: 2, type: 'questions', subheading: '觀察與思想', content: { items: ['第一題？', '第二題？'] } },
    { order: 3, type: 'richtext', subheading: '今日靈修', content: { html: '<p>靈修內文</p>' } },
    {
      order: 4,
      type: 'verse',
      subheading: '背誦經文',
      content: { ranges: [{ abbrZh: '林前', chapterStart: 15, verseStart: memoryVerse }], displayMode: 'inline' },
    },
    { order: 5, type: 'richtext', subheading: '回應與禱告', content: { html: '<p>禱告</p>' } },
  ];
}

export async function createArticle(app: INestApplication, token: string, date: string, title = `靈修 ${date}`) {
  const res = await api(app)
    .post(`/api/v1/magazines/${PUB}/articles`)
    .set(bearer(token))
    .send({ date, title, blocks: dailyBlocks() })
    .expect(201);
  return res.body as { id: string; date: string; status: string };
}
