/**
 * بصمة الجهاز (Hardware ID) — ثابتة للجهاز الرئيسي الذي يعمل عليه الخادم.
 * تُشتق من: الرقم التسلسلي للوحة الأم + معرف/تسلسل المعالج + عناوين MAC
 * (كل ما يتوفر منه)، ثم SHA-256 في صيغة WHB-XXXX-XXXX-XXXX-XXXX-XXXX.
 *
 * ملاحظة: تغيير كرت الشبكة أو اللوحة الأم يغيّر البصمة، وهذا مقصود
 * لأن الترخيص مرتبط بالجهاز. لا تُرسل هذه البصمة إلى أي جهة خارجية.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const PLACEHOLDERS = new Set([
  '',
  'none',
  'null',
  'default string',
  'to be filled by o.e.m.',
  'to be filled by oem',
  'system serial number',
  '0123456789',
  '00000000-0000-0000-0000-000000000000',
  'not specified',
  'not available',
  'unknown',
]);

let cached = null;

function clean(value) {
  const text = String(value || '').trim();
  if (!text || PLACEHOLDERS.has(text.toLowerCase())) return '';
  return text;
}

function readFileText(file) {
  try {
    return clean(fs.readFileSync(file, 'utf8'));
  } catch {
    return '';
  }
}

function command(args, commandName = 'powershell') {
  try {
    return execFileSync(commandName, args, {
      /* استعلام العتاد يجب ألا يؤخر الإقلاع — البصمة تُحفظ بعد أول حساب */
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
      .toString('utf8')
      .trim();
  } catch {
    return '';
  }
}

function platformParts() {
  if (process.platform === 'win32') {
    const out = command([
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        '(Get-CimInstance Win32_BaseBoard -ErrorAction SilentlyContinue).SerialNumber',
        '(Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1).ProcessorId',
        '(Get-CimInstance Win32_ComputerSystemProduct -ErrorAction SilentlyContinue).UUID',
      ].join('; '),
    ]);
    return out.split(/\r?\n/).map(clean);
  }

  if (process.platform === 'darwin') {
    const out = command(['-c', 'ioreg -rd1 -c IOPlatformExpertDevice'], 'sh');
    const serial = /"IOPlatformSerialNumber"\s*=\s*"([^"]+)"/.exec(out)?.[1];
    const uuid = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1];
    return [clean(serial), clean(uuid)];
  }

  const cpuinfo = (() => {
    try {
      return fs.readFileSync('/proc/cpuinfo', 'utf8');
    } catch {
      return '';
    }
  })();
  const cpuSerial = /^Serial\s*:\s*(\S+)/m.exec(cpuinfo)?.[1];
  const cpuModel = /^model name\s*:\s*(.+)$/m.exec(cpuinfo)?.[1];
  return [
    readFileText('/sys/class/dmi/id/board_serial'),
    readFileText('/sys/class/dmi/id/product_serial'),
    readFileText('/sys/class/dmi/id/product_uuid'),
    clean(cpuSerial) || clean(cpuModel),
  ];
}

function macAddresses() {
  const list = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos || []) {
      const mac = String(info.mac || '').toLowerCase();
      if (!mac || mac === '00:00:00:00:00:00' || mac === 'ff:ff:ff:ff:ff:ff') continue;
      if (info.internal) continue;
      list.push(mac);
    }
  }
  return Array.from(new Set(list)).sort();
}

function formatId(digestHex) {
  const hex = digestHex.slice(0, 20).toUpperCase();
  return `WHB-${hex.match(/.{4}/g).join('-')}`;
}

const CACHE_FILE = '.hardware-id-cache.json';

/** بصمة محفوظة من تشغيل سابق: تُرجع فورًا بدل استعلام العتاد (PowerShell/webkit بطيء) */
function readCachedId(dataDir) {
  if (!dataDir) return '';
  try {
    const payload = JSON.parse(fs.readFileSync(path.join(dataDir, CACHE_FILE), 'utf8'));
    return isHardwareId(payload?.id) ? String(payload.id).toUpperCase() : '';
  } catch {
    return '';
  }
}

function writeCachedId(dataDir, id) {
  if (!dataDir) return;
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(dataDir, CACHE_FILE),
      JSON.stringify({ id, at: new Date().toISOString() }),
      { mode: 0o600 }
    );
  } catch {
    /* الكاش تحسين سرعة فقط — لا يُفشل التشغيل */
  }
}

function fallbackId(dataDir) {
  // لا مصدر عتاد متاح (حاوية/نظام وهمي): نولّد بصمة ونحفظها بصلاحية مقيدة.
  const file = path.join(dataDir || process.cwd(), '.hardware-id');
  try {
    const stored = clean(fs.readFileSync(file, 'utf8'));
    if (/^[0-9a-f]{32,64}$/i.test(stored)) return stored.toLowerCase();
  } catch {
    /* لا ملف بعد */
  }
  const generated = crypto.randomBytes(24).toString('hex');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, generated, { mode: 0o600 });
  } catch {
    /* لا يمكن الحفظ — تبقى البصمة لهذه الجلسة فقط */
  }
  return generated;
}

/**
 * @param {{ dataDir?: string, force?: boolean }} options
 * @returns {{ id: string, sources: { board: boolean, cpu: boolean, mac: boolean, fallback: boolean } }}
 */
export function getHardwareId(options = {}) {
  if (cached && !options.force) return cached;
  /* في الحاويات وأجهزة الاختبار تُثبَّت البصمة عبر البيئة بدل استعلام العتاد،
     الذي قد يختلف بين عمليتين على الجهاز نفسه (مهلة PowerShell مثلًا). */
  const override = String(process.env.WHB_HARDWARE_ID || '').trim().toUpperCase();
  if (isHardwareId(override)) {
    cached = { id: override, sources: { board: false, cpu: false, mac: false, fallback: false, override: true } };
    return cached;
  }
  const cachedId = options.force ? '' : readCachedId(options.dataDir);
  if (cachedId) {
    cached = { id: cachedId, sources: { board: false, cpu: false, mac: false, fallback: false, cached: true } };
    return cached;
  }
  const parts = platformParts().filter(Boolean);
  const macs = macAddresses();
  const material = [...parts.map((p) => `id=${p}`), ...macs.map((m) => `mac=${m}`)].join('\n');
  let id;
  let fallback = false;
  if (material) {
    id = formatId(crypto.createHash('sha256').update(material, 'utf8').digest('hex'));
  } else {
    fallback = true;
    id = formatId(crypto.createHash('sha256').update(fallbackId(options.dataDir), 'utf8').digest('hex'));
  }
  cached = {
    id,
    sources: {
      board: Boolean(parts[0]),
      cpu: parts.length > 1 ? Boolean(parts[parts.length - 1]) : false,
      mac: macs.length > 0,
      fallback,
    },
  };
  writeCachedId(options.dataDir, id);
  return cached;
}

export function resetHardwareIdCache() {
  cached = null;
}

export function isHardwareId(value) {
  return /^WHB(-[0-9A-F]{4}){5}$/i.test(String(value || '').trim());
}
