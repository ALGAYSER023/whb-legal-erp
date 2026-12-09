'use strict';
/**
 * طريقة اللابتوب الثانية: الحفظ في مجلد Google Drive المتزامن.
 *
 * بدل الربط المباشر بـOAuth، يكتب التطبيق نسخة ZIP المشفّرة في مجلد
 * «WHB Lex» داخل مجلد Drive على القرص، ويرفعها Google Drive for desktop
 * تلقائيًا إلى حساب المكتب. لا رمز ولا خادم، والملف يبقى مشفّرًا بكلمة السر.
 *
 * الوحدة لا تستورد electron، فتُختبر في Node.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SUBFOLDER = 'WHB Lex';
const MAX_BYTES = 512 * 1024 * 1024;

/** مجلدات Drive المحتملة على macOS (CloudStorage). */
function cloudStorageDrives({ home, exists, list }) {
  const base = path.join(home, 'Library', 'CloudStorage');
  try {
    if (!exists(base)) return [];
    return (list(base) || [])
      .filter((name) => String(name).startsWith('GoogleDrive-'))
      .map((name) => path.join(base, name, 'My Drive'))
      .filter((candidate) => {
        try {
          return exists(candidate);
        } catch {
          return false;
        }
      });
  } catch {
    return [];
  }
}

/**
 * يبحث عن مجلد Drive المحلي المتزامن.
 * يعيد المسار أو null. لا ينشئ شيئًا.
 */
function detectDriveFolder({
  home = os.homedir(),
  exists = fs.existsSync,
  list = fs.readdirSync,
  platform = process.platform,
  env = process.env,
} = {}) {
  const candidates = [];
  if (platform === 'win32') {
    const profile = env.USERPROFILE || home;
    candidates.push(path.join(profile, 'Google Drive', 'My Drive'));
    for (const letter of ['G', 'H', 'I', 'J']) {
      candidates.push(`${letter}:\\My Drive`, `${letter}:\\Google Drive\\My Drive`);
    }
  }
  candidates.push(...cloudStorageDrives({ home, exists, list }));
  candidates.push(
    path.join(home, 'Google Drive', 'My Drive'),
    path.join(home, 'Google Drive'),
    path.join(home, 'My Drive')
  );
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (exists(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      /* المسار التالي */
    }
  }
  return null;
}

function safeName(value, fallback) {
  const name = String(value || '').replace(/[^\p{L}\p{N}._-]+/gu, '_').trim();
  if (!name || name === '.' || name === '..') return fallback;
  return name.slice(0, 180);
}

/** يكتب النسخة داخل مجلد «WHB Lex» في Drive ويعيد مسارها. */
function writeBackupFile({ folder, name, data, fsImpl = fs }) {
  if (!folder) throw new Error('لم يُحدَّد مجلد Google Drive على هذا الجهاز');
  const bytes = Buffer.from(data || []);
  if (!bytes.length) throw new Error('لا توجد بيانات للحفظ');
  if (bytes.length > MAX_BYTES) throw new Error('حجم النسخة أكبر من 512 م.ب');
  const targetDir = path.join(folder, SUBFOLDER);
  fsImpl.mkdirSync(targetDir, { recursive: true });
  const fileName = safeName(name, 'whb-legal-backup.zip');
  const target = path.join(targetDir, fileName);
  fsImpl.writeFileSync(target, bytes);
  /* نتأكد أن الملف على القرص بالحجم نفسه قبل إعلان النجاح (قرص ممتلئ مثلًا). */
  const written = fsImpl.statSync(target).size;
  if (written !== bytes.length) {
    throw new Error(
      `لم يُكتب الملف كاملًا في مجلد Drive — المكتوب ${written} بايت والمطلوب ${bytes.length} بايت. ` +
        'أفرغ مساحة على القرص وأعد المحاولة.'
    );
  }
  return { ok: true, path: target, folder: targetDir, name: fileName, size: written };
}

/** يخزّن المجلد الذي اختاره المستخدم يدويًا (مسار عادي، لا سرّ فيه). */
function createDriveFolderStore({ configFile, fsImpl = fs }) {
  return {
    read() {
      try {
        const parsed = JSON.parse(fsImpl.readFileSync(configFile, 'utf8'));
        return typeof parsed?.folder === 'string' ? parsed.folder : '';
      } catch {
        return '';
      }
    },
    write(folder) {
      const value = String(folder || '').trim();
      if (!value) throw new Error('مسار المجلد مطلوب');
      fsImpl.mkdirSync(path.dirname(configFile), { recursive: true });
      fsImpl.writeFileSync(configFile, JSON.stringify({ folder: value }), 'utf8');
      return value;
    },
    clear() {
      try {
        fsImpl.unlinkSync(configFile);
      } catch {
        /* لا ملف */
      }
    },
  };
}

module.exports = {
  SUBFOLDER,
  MAX_BYTES,
  detectDriveFolder,
  writeBackupFile,
  createDriveFolderStore,
};
