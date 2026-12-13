'use strict';
/**
 * مشرف الخادم المحلي لتطبيق سطح المكتب.
 * - يختار منفذًا حرًا (افتراضي 3000) ويشغّل server/index.js في عملية فرعية.
 * - ينتظر جاهزية /api/license قبل فتح الواجهة.
 * - يوجّه مخرجات الخادم إلى ملف سجل ويحتفظ بآخر الأسطر لعرضها عند الخطأ.
 *
 * مفصول عن Electron كي يُختبر مباشرة بـ Node (fork من child_process).
 */
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_TIMEOUT_MS = 60000;

function canListen(port, host) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen({ port, host, exclusive: true });
  });
}

async function findFreePort(startPort, host = '0.0.0.0', attempts = 20) {
  const start = Number(startPort) || 3000;
  for (let port = start; port < start + attempts; port += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await canListen(port, host)) return port;
  }
  throw new Error(`لا يوجد منفذ حر بين ${start} و${start + attempts - 1}. أغلق البرنامج الآخر أو أعد تشغيل الجهاز.`);
}

function probeHttp(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(url, { timeoutMs = DEFAULT_TIMEOUT_MS, intervalMs = 400, isStopped } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isStopped && isStopped()) throw new Error('توقف الخادم المحلي قبل أن يصبح جاهزًا');
    // eslint-disable-next-line no-await-in-loop
    if (await probeHttp(`${url}/api/license`)) return true;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('انتهت مهلة انتظار جاهزية الخادم المحلي');
}

function openLog(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const stream = fs.createWriteStream(file, { flags: 'a' });
  const ring = [];
  const write = (prefix, chunk) => {
    const text = String(chunk || '');
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      ring.push(line);
      if (ring.length > 40) ring.shift();
      stream.write(`${new Date().toISOString()} ${prefix} ${line}\n`);
    }
  };
  write('==', `تشغيل ${new Date().toISOString()}`);
  return {
    stream,
    write,
    tail: (count = 12) => ring.slice(-count).join('\n'),
    close: () => {
      try {
        stream.end();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * @param {object} options
 * @param {string} options.entry مسار server/index.js
 * @param {Function} options.fork دالة تشغيل (utilityProcess.fork في Electron)
 * @param {string} options.dataDir
 * @param {string} options.distDir
 * @param {string} options.logFile
 * @param {number} [options.port]
 */
async function startLocalServer({
  entry,
  fork,
  dataDir,
  distDir,
  logFile,
  port = 3000,
  host = '0.0.0.0',
  env = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  onExit,
}) {
  if (!entry || !fs.existsSync(entry)) throw new Error(`ملف الخادم غير موجود: ${entry}`);
  if (typeof fork !== 'function') throw new Error('دالة تشغيل العملية الفرعية مطلوبة');

  const actualPort = await findFreePort(port, host);
  const log = openLog(logFile);
  let exited = false;
  let exitCode = null;
  let child = null;
  let generation = 0;
  let restarting = null;

  log.write('>>', `بدء الخادم على المنفذ ${actualPort} — ${entry}`);

  const spawnChild = () => {
    exited = false;
    exitCode = null;
    const gen = ++generation;
    const proc = fork(entry, [], {
      env: {
        ...process.env,
        ...env,
        PORT: String(actualPort),
        HOST: host,
        WHB_DATA_DIR: dataDir,
        WHB_DIST_DIR: distDir,
        NODE_ENV: 'production',
      },
      stdio: 'pipe',
      serviceName: 'WHB Legal Local Server',
    });
    child = proc;
    const handleExit = (code, signal) => {
      /* خروج عملية قديمة بعد إعادة التشغيل لا يُحسب توقفًا للخادم الجديد */
      if (gen !== generation) return;
      exited = true;
      exitCode = code ?? null;
      log.write('!!', `توقف الخادم (code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''})`);
      if (typeof onExit === 'function') onExit({ code: code ?? null, signal: signal || null });
    };
    if (proc.stdout) proc.stdout.on('data', (chunk) => log.write('>>', chunk));
    if (proc.stderr) proc.stderr.on('data', (chunk) => log.write('!!', chunk));
    proc.on('exit', handleExit);
    proc.on('error', (err) => log.write('!!', `خطأ في العملية الفرعية: ${err.message}`));
    return proc;
  };

  const url = `http://127.0.0.1:${actualPort}`;
  spawnChild();
  try {
    await waitForServer(url, { timeoutMs, isStopped: () => exited });
  } catch (e) {
    const tail = log.tail();
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    log.close();
    const detail = tail ? `\n\nآخر مخرجات الخادم:\n${tail}` : '';
    throw new Error(`${e.message}${detail}`);
  }

  /** إعادة تشغيل صامتة على المنفذ نفسه دون تغيير رابط الواجهة */
  const restart = () => {
    if (restarting) return restarting;
    restarting = (async () => {
      log.write('>>', 'إعادة تشغيل تلقائية للخادم المحلي');
      generation += 1;
      const old = child;
      exited = true;
      try {
        old?.kill();
      } catch {
        /* ignore */
      }
      await Promise.race([
        new Promise((resolve) => {
          if (!old) return resolve();
          old.once('exit', resolve);
          setTimeout(resolve, 300);
        }),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);
      /* لا نبدأ العملية الجديدة قبل تحرير المنفذ نفسه */
      for (let i = 0; i < 10; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        if (await canListen(actualPort, '127.0.0.1')) break;
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      spawnChild();
      await waitForServer(url, { timeoutMs: 15000, intervalMs: 100, isStopped: () => exited });
      return true;
    })().finally(() => {
      restarting = null;
    });
    return restarting;
  };

  /** فحص صحة سريع — يُستدعى كل ثانية من مراقب العملية الرئيسية */
  const health = () => (exited ? Promise.resolve(false) : probeHttp(`${url}/api/license`, 800));

  let stopping = null;
  const stop = () => {
    if (stopping) return stopping;
    stopping = new Promise((resolve) => {
      if (exited) {
        log.close();
        return resolve();
      }
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
        log.close();
        resolve();
      }, 4000);
      child?.once('exit', () => {
        clearTimeout(timer);
        log.close();
        resolve();
      });
      try {
        child.kill();
      } catch {
        clearTimeout(timer);
        log.close();
        resolve();
      }
    });
    return stopping;
  };

  return {
    port: actualPort,
    url,
    host,
    logFile,
    stop,
    restart,
    health,
    logTail: () => log.tail(),
    isRunning: () => !exited,
    pid: () => child?.pid ?? null,
  };
}

module.exports = { startLocalServer, waitForServer, findFreePort, canListen };
