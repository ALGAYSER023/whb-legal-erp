#!/usr/bin/env node
/**
 * بناء APK إصدار موقّع محليًا — يتجنّب أخطاء التوقيع وversionCode قبل حدوثها.
 *
 * لماذا سكربت بدل `./gradlew assembleRelease` مباشرة؟
 *   1) خصائص التوقيع تُمرَّر عبر البيئة (ORG_GRADLE_PROJECT_*) لا على سطر الأوامر،
 *      فلا تظهر كلمات السر في `ps` أو في سجلّ الصدفة (bash_history).
 *   2) يقرأ كلمات السر من ~/.gradle/gradle.properties افتراضيًا، فتكتبها مرة واحدة.
 *   3) يحدّد versionCode من النسخة المثبّتة على الجهاز + 1، فلا يفشل التثبيت
 *      بـ INSTALL_FAILED_VERSION_DOWNGRADE.
 *   4) يفتح الـkeystore بـkeytool قبل البناء، فيكشف كلمة سر أو alias خاطئًا في ثوانٍ
 *      بدل انتظار Gradle دقائق ثم قراءة رسالة التوقيع الناقصة.
 *   5) بعد البناء يقارن بصمة شهادة الـAPK ببصمة الـkeystore نفسه، فلا يُسلَّم APK
 *      موقّع بمفتاح آخر (سبب INSTALL_FAILED_UPDATE_INCOMPATIBLE عند التثبيت فوق نسخة).
 *
 * لا يطبع أي كلمة سر. للاستخدام: npm run android:signed -- --help
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const APP_ID = 'ly.whb.lexmobile';
const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';
const NPX = IS_WIN ? 'npx.cmd' : 'npx';
const GRADLEW = IS_WIN ? 'gradlew.bat' : './gradlew';
const RELEASE_APK = path.join(ANDROID_DIR, 'app/build/outputs/apk/release/app-release.apk');
const VERSION_RECORD = path.join(ANDROID_DIR, 'app/build/whb-version-code.txt');
// العدّاد المشترك مع بناء GitHub Actions — ملف متتبَّع في git، يقرأه الـworkflow أيضًا
const VERSION_BASELINE = path.join(ANDROID_DIR, 'version-code.txt');
const GRADLE_HOME = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle');

const HELP = `بناء APK موقّع محليًا (${APP_ID})

الاستخدام:
  npm run android:signed
  npm run android:signed -- --version-code 42 --install

الخيارات:
  --version-code <n>   رقم الإصدار. إن لم يُحدَّد: الأعلى بين (المثبّت على الجهاز + 1)
                       و(آخر بناء محلي + 1) و(العدّاد المشترك android/version-code.txt + 1).
                       ويُرفض أي رقم لا يزيد على المثبّت أو على العدّاد المشترك.
  --version-name <s>   اسم الإصدار. الافتراضي: $WHB_VERSION_NAME ثم نسخة package.json.
  --keystore <path>    ملف التوقيع (PKCS12). الافتراضي: WHB_RELEASE_STORE_FILE من
                       ~/.gradle/gradle.properties أو من البيئة.
  --skip-web-build     لا تُعِد بناء الواجهة (استخدم dist/ الحالي) ولا تُشغّل cap sync.
  --install            ثبّت الناتج بـ adb install -r بعد نجاح التحقق.
  --serial <id>        جهاز adb محدَّد عند توصيل أكثر من جهاز.
  --help               هذه الرسالة.

خصائص التوقيع (البيئة أو ~/.gradle/gradle.properties):
  WHB_RELEASE_STORE_FILE / WHB_RELEASE_STORE_PASSWORD /
  WHB_RELEASE_KEY_ALIAS / WHB_RELEASE_KEY_PASSWORD
`;

const problems = [];
const log = (msg = '') => console.log(msg);
const ok = (msg) => console.log(`✔ ${msg}`);
const warn = (msg) => console.log(`! ${msg}`);
function fail(msg, hint) {
  console.error(`\n✖ ${msg}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { install: false, skipWebBuild: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) fail(`الخيار ${arg} يحتاج قيمة`);
      i += 1;
      return value;
    };
    if (arg === '--help' || arg === '-h') {
      console.log(HELP);
      process.exit(0);
    } else if (arg === '--version-code') opts.versionCode = next();
    else if (arg === '--version-name') opts.versionName = next();
    else if (arg === '--keystore') opts.keystore = next();
    else if (arg === '--serial') opts.serial = next();
    else if (arg === '--install') opts.install = true;
    else if (arg === '--skip-web-build') opts.skipWebBuild = true;
    else fail(`خيار غير معروف: ${arg}`, 'شغّل: npm run android:signed -- --help');
  }
  return opts;
}

function run(cmd, args, { cwd = ROOT, env = process.env, capture = false, allowFail = false } = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  const output = capture ? `${res.stdout || ''}${res.stderr || ''}` : '';
  if (!allowFail && (res.error || res.status !== 0)) {
    if (res.error) fail(`تعذّر تشغيل ${cmd}: ${res.error.message}`);
    fail(`فشل الأمر: ${cmd} ${args.join(' ')} (رمز ${res.status})`);
  }
  return { status: res.status, output, error: res.error };
}

/** يقرأ خصائص Gradle من ~/.gradle/gradle.properties (المكان الآمن لكلمات السر). */
function readGradleProperties() {
  const file = path.join(GRADLE_HOME, 'gradle.properties');
  const props = {};
  if (!fs.existsSync(file)) return props;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    props[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return props;
}

function signingConfig(opts) {
  const props = readGradleProperties();
  const pick = (...keys) => {
    for (const key of keys) {
      const value = process.env[key] ?? props[key];
      if (value && String(value).trim()) return String(value).trim();
    }
    return '';
  };
  const storeFileRaw = opts.keystore || pick('WHB_RELEASE_STORE_FILE');
  if (!storeFileRaw) {
    fail(
      'لم أجد ملف مفتاح التوقيع (WHB_RELEASE_STORE_FILE).',
      `أضِف WHB_RELEASE_STORE_FILE=${path.join(ANDROID_DIR, 'app', 'whb-release.p12')} وخصائص التوقيع الثلاث في ${path.join(GRADLE_HOME, 'gradle.properties')} ثم أعد المحاولة (docs/OPERATIONS.md).`
    );
  }
  // Gradle يحلّ المسارات النسبية إلى android/app؛ نحلّها هنا إلى مسار مطلق ونتجنّب الالتباس.
  const base = path.isAbsolute(storeFileRaw) ? storeFileRaw : path.resolve(ANDROID_DIR, 'app', storeFileRaw);
  const config = {
    storeFile: base,
    storePassword: pick('WHB_RELEASE_STORE_PASSWORD'),
    keyAlias: pick('WHB_RELEASE_KEY_ALIAS'),
    keyPassword: pick('WHB_RELEASE_KEY_PASSWORD'),
  };
  const missing = Object.entries({
    'WHB_RELEASE_STORE_PASSWORD': config.storePassword,
    'WHB_RELEASE_KEY_ALIAS': config.keyAlias,
    'WHB_RELEASE_KEY_PASSWORD': config.keyPassword,
  })
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) {
    fail(
      `خصائص التوقيع الناقصة: ${missing.join(', ')}`,
      `اضبطها في ${path.join(GRADLE_HOME, 'gradle.properties')} (أو متغيرات البيئة) ثم أعد المحاولة.`
    );
  }
  return config;
}

/** متطلّبات النظام: JDK، Android SDK، أدوات البناء، واعتماديات المشروع. */
function resolveToolchain() {
  const javaHome = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : null;
  const java = javaHome && fs.existsSync(path.join(javaHome, IS_WIN ? 'java.exe' : 'java'))
    ? path.join(javaHome, IS_WIN ? 'java.exe' : 'java')
    : 'java';
  const javaVersion = run(java, ['-version'], { capture: true, allowFail: true });
  if (javaVersion.status !== 0) {
    fail('لم يُعثر على JDK. ثبّت JDK 21 واضبط JAVA_HOME.', 'راجع docs/OPERATIONS.md → بناء APK موقّع محليًا.');
  }
  const javaMajor = Number((/version "(\d+)/.exec(javaVersion.output) || [])[1] || 0);
  if (javaMajor && javaMajor < 17) {
    fail(`إصدار Java ${javaMajor} قديم. يتطلّب المشروع JDK 17+ (والـworkflow يستخدم 21).`);
  }

  const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME;
  if (!sdk || !fs.existsSync(sdk)) {
    fail(
      'لم يُعثر على Android SDK (ANDROID_SDK_ROOT أو ANDROID_HOME).',
      'ثبّت منصة android-36 وbuild-tools 36.0.0 ثم اضبط المتغيّر، أو اكتب sdk.dir في android/local.properties.'
    );
  }

  const variables = fs.readFileSync(path.join(ANDROID_DIR, 'variables.gradle'), 'utf8');
  const compileSdk = Number((/compileSdkVersion\s*=\s*(\d+)/.exec(variables) || [])[1] || 0);
  const minSdk = Number((/minSdkVersion\s*=\s*(\d+)/.exec(variables) || [])[1] || 24);
  if (compileSdk && !fs.existsSync(path.join(sdk, 'platforms', `android-${compileSdk}`))) {
    fail(
      `منصة Android ${compileSdk} غير مثبّتة في ${sdk}.`,
      `sdkmanager "platforms;android-${compileSdk}" "build-tools;36.0.0"`
    );
  }

  const buildToolsRoot = path.join(sdk, 'build-tools');
  const buildTools = fs.existsSync(buildToolsRoot)
    ? fs
        .readdirSync(buildToolsRoot)
        .filter((name) => fs.existsSync(path.join(buildToolsRoot, name, IS_WIN ? 'apksigner.bat' : 'apksigner')))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .pop()
    : null;
  if (!buildTools) {
    fail('لم يُعثر على apksigner في Android SDK.', 'sdkmanager "build-tools;36.0.0"');
  }
  const tool = (name) => path.join(buildToolsRoot, buildTools, IS_WIN ? `${name}.bat` : name);

  const platformTools = path.join(sdk, 'platform-tools');
  const adb = path.join(platformTools, IS_WIN ? 'adb.exe' : 'adb');

  if (!fs.existsSync(path.join(ANDROID_DIR, IS_WIN ? 'gradlew.bat' : 'gradlew'))) {
    fail('مشروع أندرويد غير مكتمل: android/gradlew مفقود. ثبّت الاعتماديات بـ npm ci.');
  }
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) {
    fail('node_modules غير موجود. شغّل npm ci أولًا.');
  }

  return { javaEnv: javaHome ? { ...process.env, PATH: `${javaHome}${path.delimiter}${process.env.PATH || ''}` } : process.env, apksigner: tool('apksigner'), aapt2: tool('aapt2'), adb: fs.existsSync(adb) ? adb : null, minSdk };
}

function adbDevices(adb) {
  if (!adb) return [];
  const res = run(adb, ['devices'], { capture: true, allowFail: true });
  if (res.status !== 0) return [];
  return res.output
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(/\s+/))
    .filter((parts) => parts[0] && parts[1] === 'device')
    .map((parts) => parts[0]);
}

/** versionCode المثبّت حاليًا على الجهاز (null إن لم يتوفر جهاز). */
function installedVersionCode(toolchain, serial) {
  if (!toolchain.adb) return null;
  const devices = adbDevices(toolchain.adb);
  const target = serial || devices[0];
  if (!target) return null;
  const args = ['-s', target, 'shell', 'dumpsys', 'package', APP_ID];
  const res = run(toolchain.adb, args, { capture: true, allowFail: true });
  if (res.status !== 0) return null;
  const match = /versionCode=(\d+)/.exec(res.output);
  return { serial: target, versionCode: match ? Number(match[1]) : null };
}

function recordedVersionCode() {
  try {
    const value = Number(fs.readFileSync(VERSION_RECORD, 'utf8').trim());
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** العدّاد المشترك: أدنى رقم يبدأ منه أي بناء، سواء أتى من الـworkflow أو من هنا. */
function baselineVersionCode() {
  try {
    const value = Number(fs.readFileSync(VERSION_BASELINE, 'utf8').trim());
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function resolveVersion(opts, toolchain) {
  const installed = installedVersionCode(toolchain, opts.serial);
  const baseline = baselineVersionCode();
  // لا يقبل رقمًا أدنى من المثبّت ولا من العدّاد، فلا ينخفض الرقم بين المسارين
  const floor = Math.max(installed?.versionCode || 0, baseline);
  const explicit = opts.versionCode ?? process.env.WHB_VERSION_CODE;
  if (explicit !== undefined && explicit !== '') {
    const value = Number(explicit);
    if (!Number.isInteger(value) || value <= 0) fail(`رقم إصدار غير صالح: ${explicit}`);
    if (value <= floor) {
      const why = [
        installed?.versionCode ? `المثبّت على ${installed.serial} (${installed.versionCode})` : null,
        baseline ? `العدّاد المشترك android/version-code.txt (${baseline})` : null,
      ].filter(Boolean).join(' أو ');
      fail(
        `versionCode=${value} لا يزيد على ${why}.`,
        `استخدم --version-code ${floor + 1} على الأقل، أو احذف الخيار ليُحسب تلقائيًا.`
      );
    }
    return { versionCode: value, installed, baseline, source: opts.versionCode ? 'الخيار --version-code' : 'المتغيّر WHB_VERSION_CODE' };
  }

  const candidates = [];
  if (installed?.versionCode) candidates.push({ value: installed.versionCode + 1, source: `المثبّت على ${installed.serial} (${installed.versionCode}) + 1` });
  const recorded = recordedVersionCode();
  if (recorded) candidates.push({ value: recorded + 1, source: `آخر بناء محلي (${recorded}) + 1` });
  candidates.push({ value: baseline + 1, source: `العدّاد المشترك android/version-code.txt (${baseline}) + 1` });
  if (!candidates.length) {
    fail(
      'تعذّر تحديد versionCode: لا جهاز adb موصول ولا بناء محلي سابق.',
      'وصّل الجهاز، أو مرّر --version-code <رقم أعلى من المثبّت>. هذا ما يمنع INSTALL_FAILED_VERSION_DOWNGRADE.',
    );
  }
  candidates.sort((a, b) => b.value - a.value);
  return { versionCode: candidates[0].value, installed, baseline, source: candidates[0].source };
}

function resolveVersionName(opts) {
  if (opts.versionName) return opts.versionName;
  if (process.env.WHB_VERSION_NAME) return process.env.WHB_VERSION_NAME;
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '1.0';
  } catch {
    return '1.0';
  }
}

const normalizeDigest = (value) => String(value || '').replace(/[^0-9a-f]/gi, '').toLowerCase();

/** بصمة شهادة الـkeystore نفسه — المرجع الذي يجب أن يطابق بصمة الـAPK. */
function keystoreDigest(config) {
  const res = run(
    'keytool',
    ['-J-Duser.language=en', '-J-Duser.country=US', '-list', '-v', '-keystore', config.storeFile, '-storepass', config.storePassword, '-alias', config.keyAlias],
    { capture: true, allowFail: true }
  );
  if (res.status !== 0) return { digest: null, error: res.output.split(/\r?\n/).find((l) => l.trim()) || 'keytool فشل' };
  const line = res.output.split(/\r?\n/).find((l) => /SHA-?256/i.test(l));
  // keytool يطبع البصمة بأزواج مفصولة بنقطتين، وبعض الإصدارات بلا فواصل
  const hex = line && /((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}|[0-9A-Fa-f]{64})/.exec(line);
  return { digest: hex ? normalizeDigest(hex[1]) : null, error: hex ? null : 'تعذّر استخراج بصمة SHA-256 من مخرجات keytool' };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(ANDROID_DIR)) fail('مجلد android غير موجود — هل تعمل من جذر المشروع؟');

  log('▶ التحقق من متطلبات البناء والتوقيع');
  const config = signingConfig(opts);
  if (!fs.existsSync(config.storeFile)) {
    fail(`ملف المفتاح غير موجود: ${config.storeFile}`, 'صحّح WHB_RELEASE_STORE_FILE — لا تُنشئ مفتاحًا جديدًا إن كان التطبيق منشورًا.');
  }
  if (fs.statSync(config.storeFile).size === 0) fail(`ملف المفتاح فارغ: ${config.storeFile}`, 'أعد نسخه من خزنة كلمات السر.');
  const toolchain = resolveToolchain();

  const keystore = keystoreDigest(config);
  if (keystore.digest) {
    ok(`الـkeystore يُفتح بالاسم المستعار ${config.keyAlias} — بصمة SHA-256 ${keystore.digest.match(/.{2}/g).join(':').toUpperCase()}`);
  } else {
    fail(
      `تعذّر فتح الـkeystore بالاسم المستعار ${config.keyAlias}: ${keystore.error}`,
      'تحقّق من WHB_RELEASE_STORE_PASSWORD وWHB_RELEASE_KEY_ALIAS وWHB_RELEASE_KEY_PASSWORD في gradle.properties. غالبًا كلمة سر المخزن تختلف عن كلمة سر المفتاح.'
    );
  }

  const version = resolveVersion(opts, toolchain);
  const versionName = resolveVersionName(opts);
  ok(`versionCode=${version.versionCode} (المصدر: ${version.source})، versionName=${versionName}`);

  const expectedEnv = normalizeDigest(process.env.ANDROID_CERT_SHA256);
  if (expectedEnv && expectedEnv !== keystore.digest) {
    fail(
      'بصمة الـkeystore لا تطابق ANDROID_CERT_SHA256.',
      'هذا ليس المفتاح الذي وُقّعت به النسخة المثبّتة/المنشورة. لا تبنِ به تحديثًا: استخدم المفتاح الأصلي.'
    );
  }

  if (opts.skipWebBuild) {
    if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) fail('لا يوجد dist/ — أعد التشغيل بلا --skip-web-build.');
  } else {
    log('\n▶ [1/3] بناء الواجهة (npm run build)');
    run(NPM, ['run', 'build']);
    log('\n▶ [2/3] مزامنة Capacitor (cap sync android)');
    run(NPX, ['cap', 'sync', 'android']);
  }

  log('\n▶ [3/3] بناء APK إصدار موقّع (assembleRelease)');
  const gradleEnv = {
    ...toolchain.javaEnv,
    // تُقرأ في android/app/build.gradle كخصائص Gradle — عبر البيئة لا سطر الأوامر
    ORG_GRADLE_PROJECT_WHB_RELEASE_STORE_FILE: config.storeFile,
    ORG_GRADLE_PROJECT_WHB_RELEASE_STORE_PASSWORD: config.storePassword,
    ORG_GRADLE_PROJECT_WHB_RELEASE_KEY_ALIAS: config.keyAlias,
    ORG_GRADLE_PROJECT_WHB_RELEASE_KEY_PASSWORD: config.keyPassword,
    ORG_GRADLE_PROJECT_WHB_VERSION_CODE: String(version.versionCode),
    ORG_GRADLE_PROJECT_WHB_VERSION_NAME: versionName,
  };
  run(GRADLEW, ['assembleRelease', '--no-daemon', `-PWHB_VERSION_CODE=${version.versionCode}`, `-PWHB_VERSION_NAME=${versionName}`], { cwd: ANDROID_DIR, env: gradleEnv });

  if (!fs.existsSync(RELEASE_APK)) fail(`لم يُنتج Gradle الملف المتوقّع: ${path.relative(ROOT, RELEASE_APK)}`);

  log('\n▶ التحقق من التوقيع والبصمة وبيانات الحزمة');
  const verified = run(toolchain.apksigner, ['verify', '--verbose', '--print-certs', '--min-sdk-version', String(toolchain.minSdk), RELEASE_APK], { capture: true, allowFail: true });
  if (verified.status !== 0) fail(`apksigner رفض الـAPK:\n${verified.output}`, 'هذا يعني أن الملف غير موقّع أو تالفًا — لا توزّعه.');
  const certLine = /certificate SHA-256 digest:\s*([0-9a-fA-F]+)/.exec(verified.output);
  const apkDigest = certLine ? normalizeDigest(certLine[1]) : '';
  if (!apkDigest) fail('تعذّر استخراج بصمة شهادة الـAPK من apksigner.');
  if (apkDigest !== keystore.digest) {
    fail(`بصمة شهادة الـAPK (${apkDigest}) لا تطابق الـkeystore (${keystore.digest}).`, 'APK هذا لن يُثبَّت فوق النسخة الحالية.');
  }
  ok(`التوقيع سليم وبصمة الشهادة تطابق الـkeystore: ${apkDigest.match(/.{2}/g).join(':').toUpperCase()}`);

  const badging = run(toolchain.aapt2, ['dump', 'badging', RELEASE_APK], { capture: true, allowFail: true });
  const pkg = /package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'/.exec(badging.output);
  if (!pkg) fail('تعذّر قراءة بيانات الحزمة من الـAPK بـaapt2.');
  if (pkg[1] !== APP_ID) fail(`applicationId في الـAPK هو ${pkg[1]} والمتوقّع ${APP_ID}.`);
  if (Number(pkg[2]) !== version.versionCode) fail(`versionCode في الـAPK ${pkg[2]} والمطلوب ${version.versionCode}.`);
  ok(`الحزمة ${pkg[1]} — versionCode=${pkg[2]} versionName=${pkg[3]}`);

  const releaseDir = path.join(ROOT, 'release');
  fs.mkdirSync(releaseDir, { recursive: true });
  const output = path.join(releaseDir, `WHB-Lex-Mobile-${versionName}-release.apk`);
  fs.copyFileSync(RELEASE_APK, output);
  fs.mkdirSync(path.dirname(VERSION_RECORD), { recursive: true });
  fs.writeFileSync(VERSION_RECORD, `${version.versionCode}\n`);
  ok(`النسخة الجاهزة للتوزيع: ${path.relative(ROOT, output)}`);

  // رفع العدّاد المشترك يجعل بناء GitHub Actions القادم أعلى من هذه النسخة
  if (version.versionCode > version.baseline) {
    fs.writeFileSync(VERSION_BASELINE, `${version.versionCode}\n`);
    ok(
      `العدّاد المشترك android/version-code.txt صار ${version.versionCode} — التزمه (git add android/version-code.txt)\n` +
        '  وإلا فقد ينتج بناء GitHub Actions رقمًا أدنى فيُرفض التثبيت فوق هذه النسخة.'
    );
  }

  if (opts.install) {
    if (!toolchain.adb) fail('adb غير موجود في Android SDK — لا يمكن التثبيت.');
    const serial = opts.serial || adbDevices(toolchain.adb)[0];
    if (!serial) fail('لا جهاز adb موصول. وصّل الجهاز وفعّل تصحيح USB ثم أعد --install.');
    log(`\n▶ التثبيت فوق النسخة الحالية على ${serial}`);
    const install = run(toolchain.adb, ['-s', serial, 'install', '-r', RELEASE_APK], { capture: true, allowFail: true });
    log(install.output.trim());
    if (install.status !== 0 || !/Success/i.test(install.output)) {
      const signatureClash = /UPDATE_INCOMPATIBLE|signatures do not match/i.test(install.output);
      fail(
        signatureClash
          ? 'النسخة المثبّتة موقّعة بمفتاح آخر، فلا يقبلها Android كتحديث.'
          : 'فشل التثبيت.',
        signatureClash
          ? 'لا تحذف التطبيق (ستفقد بيانات المكتب المحلية). ابنِ بالمفتاح الأصلي نفسه، أو انسخ قاعدة البيانات داخليًا ثم ثبّت نسخة نظيفة.'
          : 'راجع الرسالة أعلاه؛ المساحة أو إصدار Android أدنى من 7.0 أسباب شائعة.'
      );
    }
    const after = installedVersionCode(toolchain, serial);
    ok(`تم التثبيت — versionCode على الجهاز الآن ${after?.versionCode ?? 'غير مقروء'}`);
    log('  تحقّق بعد التثبيت: بقاء الموكلين والقضايا، نجاح الدخول، وبقاء الجلسة بعد إغلاق التطبيق.');
  } else {
    log(`\nللتثبيت فوق النسخة الحالية: adb install -r "${path.relative(ROOT, RELEASE_APK)}"`);
  }

  log('\n✔ انتهى بناء APK موقّع محليًا بنجاح');
}

main();
