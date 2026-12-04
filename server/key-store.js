/**
 * مخزن مفاتيح نظام التشغيل — المفتاح الرئيسي لا يسكن مجلد البيانات أبدًا.
 *
 * المنصات المدعومة:
 *   Windows : DPAPI (ConvertTo-SecureString/ConvertFrom-SecureString) — مربوط
 *             بحساب المستخدم والجهاز، وملفه في %APPDATA% لا في data/.
 *   macOS   : Keychain عبر `security`.
 *   Linux   : Secret Service عبر `secret-tool` (GNOME Keyring/KWallet).
 *   بديل    : ملف بصلاحية 0600 داخل مجلد إعدادات المستخدم (~/.config/whb-lex)
 *             خارج مجلد البيانات والنسخ — يُستخدم فقط عند غياب خدمة مفاتيح.
 *
 * كل القيم نصوص (المفتاح المغلَّف أو سر النظام بصيغة base64) وليست مفاتيح خام.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function defaultFallbackDir() {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'WHB Lex', 'keyring');
  }
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'whb-lex', 'keyring');
}

function hasCommand(command) {
  try {
    const probe = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(probe, [command], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function safeFileName(name) {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '_');
}

export class SystemKeyStore {
  constructor({ service = 'whb-lex', fallbackDir } = {}) {
    this.service = service;
    this.fallbackDir = fallbackDir || defaultFallbackDir();
    if (process.platform === 'win32') this.backend = 'dpapi';
    else if (process.platform === 'darwin') this.backend = 'keychain';
    else if (hasCommand('secret-tool')) this.backend = 'libsecret';
    else this.backend = 'file';
  }

  /** اسم المخزن كما يظهر في السجل/الواجهة */
  get kind() {
    return this.backend;
  }

  get description() {
    return {
      dpapi: 'Windows DPAPI',
      keychain: 'macOS Keychain',
      libsecret: 'Secret Service (libsecret)',
      file: 'ملف محمي بصلاحية 0600 خارج مجلد البيانات',
    }[this.backend];
  }

  _filePath(name) {
    return path.join(this.fallbackDir, `${safeFileName(name)}.key`);
  }

  get(name) {
    try {
      if (this.backend === 'dpapi') return this._dpapiRead(name);
      if (this.backend === 'keychain') return this._macRead(name);
      if (this.backend === 'libsecret') return this._secretToolRead(name);
    } catch {
      /* أي خلل في خدمة المفاتيح يسقط إلى الملف المحمي بدل فقد البيانات */
    }
    return this._fileRead(name);
  }

  set(name, value) {
    const text = String(value ?? '');
    try {
      if (this.backend === 'dpapi') return this._dpapiWrite(name, text);
      if (this.backend === 'keychain') return this._macWrite(name, text);
      if (this.backend === 'libsecret') return this._secretToolWrite(name, text);
      return this._fileWrite(name, text);
    } catch (e) {
      // خدمة المفاتيح غير متاحة (جلسة CI، خدمة مقفلة، صلاحية): لا نُسقط
      // التطبيق — نكتب في الملف المحمي 0600 خارج مجلد البيانات ونكمل.
      console.error(`key-store: ${this.backend} غير متاح (${e?.message || e}) — استخدام الملف المحمي`);
      return this._fileWrite(name, text);
    }
  }

  delete(name) {
    try {
      if (this.backend === 'keychain') {
        execFileSync('security', ['delete-generic-password', '-s', this.service, '-a', name], { stdio: 'ignore' });
      } else if (this.backend === 'libsecret') {
        spawnSync('secret-tool', ['clear', 'service', this.service, 'key', name], { stdio: 'ignore' });
      }
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(this._filePath(name), { force: true });
    } catch {
      /* ignore */
    }
  }

  /* ----------------------------- Windows DPAPI ----------------------------- */
  _dpapiFile(name) {
    const dir = path.join(process.env.APPDATA || os.homedir(), 'WHB Lex', 'keyring');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return path.join(dir, `${safeFileName(name)}.dpapi`);
  }

  _dpapiRead(name) {
    const file = this._dpapiFile(name);
    if (!fs.existsSync(file)) return null;
    const script = [
      '$ErrorActionPreference = "Stop"',
      '$sec = ConvertTo-SecureString (Get-Content -Raw -LiteralPath $env:WHB_DPAPI_FILE)',
      '$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)',
      'try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }',
    ].join('; ');
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, WHB_DPAPI_FILE: file },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return out ? out.trim() : null;
  }

  _dpapiWrite(name, value) {
    const file = this._dpapiFile(name);
    const script = [
      '$ErrorActionPreference = "Stop"',
      '$sec = ConvertTo-SecureString $env:WHB_DPAPI_VALUE -AsPlainText -Force',
      'ConvertFrom-SecureString $sec | Set-Content -LiteralPath $env:WHB_DPAPI_FILE -NoNewline',
    ].join('; ');
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, WHB_DPAPI_FILE: file, WHB_DPAPI_VALUE: value },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch (e) {
      const detail = String(e?.stderr || '').trim().split(/\r?\n/).slice(-3).join(' | ');
      throw new Error(`DPAPI: ${detail || e?.message || 'فشل تشفير المفتاح'}`);
    }
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* ignore */
    }
  }

  /* ----------------------------- macOS Keychain ---------------------------- */
  _macRead(name) {
    return execFileSync('security', ['find-generic-password', '-s', this.service, '-a', name, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  }

  _macWrite(name, value) {
    execFileSync('security', ['add-generic-password', '-U', '-s', this.service, '-a', name, '-w', value], {
      stdio: 'ignore',
    });
  }

  /* --------------------------- Linux Secret Service ------------------------ */
  _secretToolRead(name) {
    return execFileSync('secret-tool', ['lookup', 'service', this.service, 'key', name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  }

  _secretToolWrite(name, value) {
    const res = spawnSync('secret-tool', ['store', '--label', `${this.service} ${name}`, 'service', this.service, 'key', name], {
      input: value,
      encoding: 'utf8',
    });
    if (res.status !== 0) throw new Error('secret-tool store failed');
  }

  /* ------------------------------- ملف احتياطي ---------------------------- */
  _fileRead(name) {
    try {
      return fs.readFileSync(this._filePath(name), 'utf8').trim();
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  _fileWrite(name, value) {
    fs.mkdirSync(this.fallbackDir, { recursive: true, mode: 0o700 });
    const file = this._filePath(name);
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, value, { mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* ignore */
    }
    fs.renameSync(tmp, file);
  }
}
