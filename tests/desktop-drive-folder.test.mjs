/**
 * اختبار «رفع إلى Drive» عبر مجلد Google Drive المتزامن في نسخة اللابتوب:
 * اكتشاف المجلد، الكتابة داخل مجلد WHB Lex، منع الاجتياز، وتخزين اختيار المستخدم.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  SUBFOLDER,
  createDriveFolderStore,
  detectDriveFolder,
  writeBackupFile,
} = require('../electron/drive-folder.cjs');

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whb-drive-folder-'));
}

test('يكتشف مجلد Google Drive المتزامن على ويندوز وماك ولينكس', () => {
  const home = tempHome();
  const myDrive = path.join(home, 'Google Drive', 'My Drive');
  fs.mkdirSync(myDrive, { recursive: true });
  assert.equal(detectDriveFolder({ home, platform: 'linux', env: {} }), myDrive);
  assert.equal(detectDriveFolder({ home, platform: 'darwin', env: {} }), myDrive);
  fs.rmSync(home, { recursive: true, force: true });

  const cloud = tempHome();
  const cloudDrive = path.join(cloud, 'Library', 'CloudStorage', 'GoogleDrive-office@example.com', 'My Drive');
  fs.mkdirSync(cloudDrive, { recursive: true });
  assert.equal(detectDriveFolder({ home: cloud, platform: 'darwin', env: {} }), cloudDrive);
  fs.rmSync(cloud, { recursive: true, force: true });
});

test('لا يخترع مجلدًا غير موجود', () => {
  const home = tempHome();
  assert.equal(detectDriveFolder({ home, platform: 'linux', env: {} }), null);
  fs.rmSync(home, { recursive: true, force: true });
});

test('يكتب النسخة داخل مجلد WHB Lex ويمنع اجتياز المسار', () => {
  const home = tempHome();
  const bytes = new Uint8Array([80, 75, 3, 4, 9]);
  const saved = writeBackupFile({ folder: home, name: '../x/y.zip', data: bytes });
  assert.equal(saved.folder, path.join(home, SUBFOLDER));
  assert.equal(saved.path, path.join(home, SUBFOLDER, '.._x_y.zip'), 'الشرطة المائلة تُستبدل');
  assert.deepEqual(Array.from(fs.readFileSync(saved.path)), Array.from(bytes));
  assert.equal(saved.size, 5);

  /* الحروف العربية تبقى، والمسافة تصير شرطة سفلية مثل مسار أندرويد */
  const arabic = writeBackupFile({ folder: home, name: 'نسخة المكتب.zip', data: bytes });
  assert.equal(path.basename(arabic.path), 'نسخة_المكتب.zip');
  assert.throws(() => writeBackupFile({ folder: '', name: 'a.zip', data: bytes }), /مجلد Google Drive/);
  assert.throws(() => writeBackupFile({ folder: home, name: 'a.zip', data: new Uint8Array() }), /لا توجد بيانات/);
  fs.rmSync(home, { recursive: true, force: true });
});

test('يخزّن المجلد الذي اختاره المستخدم ويعيده', () => {
  const home = tempHome();
  const configFile = path.join(home, 'userData', 'drive-folder.json');
  const store = createDriveFolderStore({ configFile });
  assert.equal(store.read(), '');
  assert.equal(store.write(path.join(home, 'My Drive')), path.join(home, 'My Drive'));
  assert.equal(store.read(), path.join(home, 'My Drive'));
  store.clear();
  assert.equal(store.read(), '');
  assert.throws(() => store.write(''), /مسار المجلد مطلوب/);
  fs.rmSync(home, { recursive: true, force: true });
});
