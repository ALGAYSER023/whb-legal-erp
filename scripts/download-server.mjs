/**
 * خادم تنزيل مؤقت — يعرض صفحة التنزيل ويسمح بتحميل ملفين فقط:
 *   - مثبّت سطح المكتب release/WHB-Lex-Setup-1.0.0.exe
 *   - أداة التراخيص admin-tools/license-generator.html (سرّية)
 * لا قائمة ملفات ولا وصول لأي مسار آخر.
 *
 * التشغيل: node scripts/download-server.mjs [port]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || process.env.DOWNLOAD_PORT || 4173);
const HOST = process.env.DOWNLOAD_HOST || '0.0.0.0';

const PAGE = path.join(ROOT, 'downloads/index.html');
const FILES = {
  '/download/WHB-Lex-Setup-1.0.0.exe': {
    file: path.join(ROOT, 'release/WHB-Lex-Setup-1.0.0.exe'),
    type: 'application/vnd.microsoft.portable-executable',
    name: 'WHB-Lex-Setup-1.0.0.exe',
  },
  '/download/WHB-Lex-Mobile.apk': {
    file: path.join(ROOT, 'release/WHB-Lex-Mobile.apk'),
    type: 'application/vnd.android.package-archive',
    name: 'WHB-Lex-Mobile.apk',
  },
  '/download/license-generator.html': {
    file: path.join(ROOT, 'admin-tools/license-generator.html'),
    type: 'text/html; charset=utf-8',
    name: 'license-generator.html',
  },
  '/download/download.js': {
    file: path.join(ROOT, 'downloads/download.js'),
    type: 'text/javascript; charset=utf-8',
  },
  '/brand/whb-lex-icon.svg': {
    file: path.join(ROOT, 'public/brand/whb-lex-icon.svg'),
    type: 'image/svg+xml',
  },
};

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
};

function servePage(res) {
  const html = fs.readFileSync(PAGE);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': html.length,
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    ...securityHeaders,
  });
  res.end(html);
}

function serveFile(req, res, entry) {
  let stat;
  try {
    stat = fs.statSync(entry.file);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders });
    return res.end('الملف غير موجود');
  }
  const headers = {
    'Content-Type': entry.type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    ...securityHeaders,
    ...(entry.name ? { 'Content-Disposition': `attachment; filename="${entry.name}"` } : {}),
  };
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        res.writeHead(206, {
          ...headers,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1,
        });
        return fs.createReadStream(entry.file, { start, end }).pipe(res);
      }
    }
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}`, ...securityHeaders });
    return res.end();
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(entry.file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', ...securityHeaders });
    return res.end();
  }
  if (url.pathname === '/' || url.pathname === '/index.html') return servePage(res);
  const entry = FILES[url.pathname];
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders });
    return res.end('غير موجود');
  }
  serveFile(req, res, entry);
});

server.listen(PORT, HOST, () => {
  console.log(`صفحة التنزيل المؤقتة: http://localhost:${PORT}`);
  console.log('تتضمن: مثبّت سطح المكتب، تطبيق الأندرويد، وأداة التراخيص (سرّية).');
});
