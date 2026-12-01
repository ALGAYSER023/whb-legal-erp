/**
 * هوية المكتب في الترويسة: تُقرأ من إعدادات المكتب، وإذا لم تُخصّص بعد
 * تُستمد من ملف الترخيص، فلا تظهر هوية مكتب آخر أو هوية المنتج في نسخة مباعة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readOffice } from '../worker/letterhead.js';
import { ensureSchema } from '../worker/index.js';
import { letterheadHeaderHtml, letterheadFooterHtml } from '../shared/letterhead-theme.js';
import { LocalD1 } from '../server/d1.js';

async function makeEnv(licenseOffice) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-office-'));
  const db = new LocalD1(path.join(dir, 'db.sqlite'));
  const env = {
    DB: db,
    FILES: {
      async get() {
        return null;
      },
    },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 20, office: licenseOffice },
  };
  await ensureSchema(env);
  return { env, dir };
}

async function saveLetterhead(env, payload) {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO office_settings (setting_key, setting_value, updated_at) VALUES ('minute_letterhead', ?, ?)"
  )
    .bind(JSON.stringify(payload), new Date().toISOString())
    .run();
}

test('الترويسة تستمد اسم المكتب من الترخيص عند غياب إعدادات المكتب', async () => {
  const { env } = await makeEnv('مكتب النور للمحاماة والاستشارات');
  const office = await readOffice(env);
  assert.equal(office.name, 'مكتب النور للمحاماة والاستشارات');
  assert.match(office.footer, /مكتب النور للمحاماة والاستشارات/);

  const header = letterheadHeaderHtml(office);
  assert.match(header, /مكتب النور للمحاماة والاستشارات/);
  const footer = letterheadFooterHtml(office);
  assert.match(footer, /مكتب النور للمحاماة والاستشارات/);
});

test('إعدادات المكتب تتقدم على اسم الترخيص، والتذييل بيانات المكتب فقط', async () => {
  const { env } = await makeEnv('مكتب الترخيص');
  await saveLetterhead(env, {
    officeName: 'مكتب الرشاد للمحاماة',
    department: 'المحاماة والاستشارات القانونية',
    officeNameEn: 'Al-Rashad Law Office',
    footer: 'ترويسة مخصصة — صنعاء',
    managerName: 'الأستاذ محمد الرشاد',
  });

  const office = await readOffice(env);
  assert.equal(office.name, 'مكتب الرشاد للمحاماة');
  assert.equal(office.nameEn, 'Al-Rashad Law Office');
  assert.match(office.footer, /مكتب الرشاد للمحاماة/);
  assert.ok(!office.footer.includes('وَهْب'));
  assert.equal(office.department, 'المحاماة والاستشارات القانونية');

  const header = letterheadHeaderHtml(office);
  assert.match(header, /مكتب الرشاد للمحاماة/);
  assert.match(header, /الأستاذ محمد الرشاد/);
  assert.doesNotMatch(header, /مكتب الترخيص/);
  assert.match(letterheadFooterHtml(office), /مكتب الرشاد للمحاماة/);
});

test('غياب الترخيص والإعدادات: اسم عام بديل ولا يظهر اسم النظام إطلاقًا', async () => {
  const { env } = await makeEnv(null);
  const office = await readOffice(env);
  assert.equal(office.name, 'مكتب المحاماة');
  assert.ok(office.footer.length > 0);
  const header = letterheadHeaderHtml(office);
  const footer = letterheadFooterHtml(office);
  assert.match(header, /مكتب المحاماة/);
  assert.doesNotMatch(header, /وَهْب|WHB\s*Lex/i);
  assert.doesNotMatch(footer, /وَهْب|WHB\s*Lex/i);
});

test('اسم المكتب القديم المطابق لهوية النظام لا يُطبع ويُستبدل باسم الترخيص', async () => {
  const { env } = await makeEnv('مكتب العدالة للمحاماة');
  await saveLetterhead(env, { officeName: 'وَهْب ليكس | WHB Lex' });
  const office = await readOffice(env);
  assert.equal(office.name, 'مكتب العدالة للمحاماة');
  assert.doesNotMatch(letterheadHeaderHtml(office), /وَهْب|WHB\s*Lex/i);
  assert.doesNotMatch(letterheadFooterHtml(office), /وَهْب|WHB\s*Lex/i);
});
