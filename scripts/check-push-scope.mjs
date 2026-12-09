#!/usr/bin/env node
/**
 * فحص مبكر لخطاف pre-push: هل يحمل رمّز الدفع نطاق `workflow`؟
 *
 * GitHub يرفض أي دفع يعدّل `.github/workflows/` إن كان رمّز الوصول الشخصي بلا
 * نطاق `workflow` (رسالة: refusing to allow a Personal Access Token to create or
 * update workflow … without `workflow` scope). الرفض يأتي بعد أن يكون الدفع قد
 * بدأ، أي بعد دقائق `npm run verify`. هذا السكربت يقرأ أسطر pre-push من المدخل
 * القياسي، ويعرف الملفات المتغيّرة في النطاق المدفوع، فإن لم يشمل النطاق أي
 * ملف workflow توقّف فورًا بلا أي طلب شبكة.
 *
 * الاستخدام:
 *   .githooks/pre-push يمرّر مدخلاته هنا تلقائيًا.
 *   يدويًا: node scripts/check-push-scope.mjs < pre-push-input.txt
 *
 * التجاوز الاضطراري مرة واحدة: WHB_SKIP_SCOPE=1 git push
 *
 * حدود مقصودة:
 * - رمّز دقيق (fine-grained) أو رمّز تطبيق GitHub لا يُعلن نطاقاته في ترويسة
 *   `x-oauth-scopes`، فلا يمكن الحكم عليه محليًا؛ يُطبع تنبيه ويُكمَل الدفع،
 *   لأن المنع الفعلي يبقى عند GitHub. لا نُفشل دفعًا سليمًا بسبب عدم قدرتنا على القراءة.
 * - عدم وجود رمّز في البيئة ليس خطأ: الدفع قد يستخدم مساعد اعتماد أو SSH.
 * - لا يُطبع الرمّز ولا أي جزء منه.
 */
import { spawnSync } from 'node:child_process';

const REQUIRED_SCOPE = 'workflow';
const WORKFLOWS_PREFIX = '.github/workflows/';
const API = 'https://api.github.com/user';
const TIMEOUT_MS = 8000;
const GIT = process.platform === 'win32' ? 'git.exe' : 'git';

function git(args) {
  return spawnSync(GIT, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function root() {
  const r = git(['rev-parse', '--show-toplevel']);
  return r.status === 0 ? r.stdout.trim() : process.cwd();
}

const ROOT = root();

function gitAt(args) {
  return spawnSync(GIT, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function ok(args) {
  const r = gitAt(args);
  return r.status === 0 ? r.stdout : null;
}

const ZERO = /^0+$/;

async function readStdin() {
  if (process.stdin.isTTY) return '';
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/** أسطر pre-push: <local ref> <local sha> <remote ref> <remote sha> */
function parsePushLines(text) {
  const pushes = [];
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4) continue;
    const [localRef, localSha, remoteRef, remoteSha] = fields;
    if (!localSha || ZERO.test(localSha)) continue; // حذف مرجع محلي: لا محتوى مدفوع
    pushes.push({ localRef, localSha, remoteRef, remoteSha });
  }
  return pushes;
}

/** أسماء الملفات التي يغيّرها هذا الدفع */
function changedFiles(pushes) {
  const files = new Set();
  const add = (out) => {
    if (!out) return;
    for (const name of out.split('\n')) if (name.trim()) files.add(name.trim());
  };

  if (pushes.length === 0) {
    // تشغيل يدوي بلا مدخلات: قارن الفرع الحالي بمرجعه البعيد إن وُجد
    const upstream = ok(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    const base = upstream
      ? ok(['merge-base', upstream.trim(), 'HEAD'])
      : (ok(['rev-parse', '--verify', 'origin/main']) || '').trim();
    if (base) add(ok(['diff', '--name-only', base.trim(), 'HEAD']));
    else add(ok(['ls-tree', '-r', '--name-only', 'HEAD']));
    return files;
  }

  for (const push of pushes) {
    if (push.remoteSha && !ZERO.test(push.remoteSha)) {
      const hasObject = ok(['cat-file', '-e', `${push.remoteSha}^{commit}`]);
      if (hasObject !== null) {
        add(ok(['diff', '--name-only', push.remoteSha, push.localSha]));
        continue;
      }
    }
    // فرع جديد أو مرجع بعيد غير موجود محليًا: كل شجرة ما يُدفع
    add(ok(['ls-tree', '-r', '--name-only', push.localSha]));
  }
  return files;
}

function remoteHost() {
  const url = (ok(['remote', 'get-url', 'origin']) || '').trim();
  if (!url) return null;
  if (/github\.com[:/]/i.test(url)) return 'github.com';
  return url;
}

function scopesOf(headerValue) {
  return (headerValue || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function main() {
  if (process.env.WHB_SKIP_SCOPE === '1') {
    console.log('pre-push/نطاق: تخطي فحص نطاق workflow (WHB_SKIP_SCOPE=1)');
    return;
  }

  const host = remoteHost();
  if (host === null) {
    console.log('pre-push/نطاق: لا مرجع origin — تخطي الفحص');
    return;
  }
  if (host !== 'github.com') {
    console.log(`pre-push/نطاق: المستودع البعيد ليس github.com (${host}) — تخطي الفحص`);
    return;
  }

  const files = changedFiles(parsePushLines(await readStdin()));
  const workflows = [...files].filter((name) => name.startsWith(WORKFLOWS_PREFIX));
  if (workflows.length === 0) {
    console.log('pre-push/نطاق: لا تعديل على .github/workflows — لا حاجة لنطاق workflow');
    return;
  }

  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  if (!token) {
    console.warn(
      'pre-push/نطاق: ⚠ لا رمّز في GH_TOKEN/GITHUB_TOKEN، فتعذّر التحقق من نطاق workflow.\n' +
        '  الدفع يعدّل .github/workflows، وسيرفضه GitHub إن كان الرمّز بلا نطاق workflow.'
    );
    return;
  }

  let response;
  try {
    response = await fetch(API, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'whb-pre-push-scope-check',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    console.warn(`pre-push/نطاق: ⚠ تعذّر الوصول إلى GitHub API (${error.name}) — يُكمَل الدفع بلا فحص`);
    return;
  }

  if (response.status === 401) {
    fail(
      '✖ pre-push/نطاق: الرمّز في GH_TOKEN/GITHUB_TOKEN غير صالح أو منتهٍ (HTTP 401).\n' +
        '  لم يُشغَّل التحقق الشامل ولم يُدفع شيء.'
    );
  }
  if (!response.ok) {
    console.warn(
      `pre-push/نطاق: ⚠ GitHub API أعاد HTTP ${response.status}، فتعذّر قراءة نطاقات الرمّز — يُكمَل الدفع.`
    );
    return;
  }

  // رمّز دقيق/تطبيق: الترويسة غائبة، والنطاقات لا تُقرأ بهذه الطريقة
  if (!response.headers.has('x-oauth-scopes')) {
    console.warn(
      'pre-push/نطاق: ⚠ الرمّز دقيق أو رمّز تطبيق (لا يعلن نطاقاته في x-oauth-scopes)،\n' +
        '  فتعذّر التحقق محليًا. إن كان بلا صلاحية Workflows سيرفض GitHub الدفع بعد التحقق الشامل.'
    );
    return;
  }

  const scopes = scopesOf(response.headers.get('x-oauth-scopes'));
  if (scopes.includes(REQUIRED_SCOPE)) {
    console.log(`pre-push/نطاق: ✔ الرمّز يحمل نطاق ${REQUIRED_SCOPE} (${scopes.join(', ') || 'بلا نطاقات أخرى'})`);
    return;
  }

  const list = workflows.slice(0, 5).map((name) => `  - ${name}`).join('\n');
  const more = workflows.length > 5 ? `\n  … و${workflows.length - 5} ملفًا آخر` : '';
  fail(
    `✖ pre-push/نطاق: هذا الدفع يعدّل ملفات workflow، والرمّز لا يحمل نطاق «${REQUIRED_SCOPE}».\n` +
      `  نطاقات الرمّز الحالية: ${scopes.join(', ') || '(لا شيء)'}\n` +
      `  الملفات:\n${list}${more}\n\n` +
      '  GitHub سيرفض الدفع برسالة:\n' +
      '    refusing to allow a Personal Access Token to create or update workflow … without `workflow` scope\n' +
      '  أوقفنا الدفع هنا قبل تشغيل npm run verify حتى لا تُهدر دقائق التحقق.\n\n' +
      '  الحل: أنشئ رمّزًا بنطاقي repo وworkflow (Settings → Developer settings →\n' +
      '  Personal access tokens) وحدّث السر الذي يقرأه GH_TOKEN، ثم أعد الدفع.\n' +
      '  أو ادفع التغيير من جهازك. للتجاوز الاضطراري مرة واحدة: WHB_SKIP_SCOPE=1 git push'
  );
}

await main();
