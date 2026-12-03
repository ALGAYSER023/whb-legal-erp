/**
 * اكتشاف خادم المكتب بلا أي إعداد من المحامي.
 *
 * الأولوية:
 *  1) عنوان ثابت مضمّن وقت بناء APK (VITE_API_BASE_URL).
 *  2) رابط نفق المكتب المحفوظ أو المضمّن (VITE_OFFICE_TUNNEL_URL).
 *  3) اسم mDNS محلي شائع (whb-lex.local) إن دعمه الجهاز.
 *  4) مسح الشبكة المحلية على المنفذ 3000.
 *
 * لا نطلب من المستخدم أي IP أو QR. كل ما يحدث هنا في الخلفية، وعند العثور
 * على خادم مكتب صالح يُحفظ عنوانه وتُقرأ إعدادات النفق النشط من الخادم.
 */
import {
  BUILD_SERVER_URL,
  BUILD_TUNNEL_URL,
  clearDeviceToken,
  getOfficeTunnelUrl,
  getServerUrl,
  isNativeApp,
  normalizeServer,
  saveOfficeTunnelUrl,
  saveServerUrl,
} from './connection';

const HEALTH_TIMEOUT_MS = 900;
const SCAN_DEADLINE_MS = 12000;
const SCAN_PORT = 3000;

let discovery: Promise<string> | null = null;

const unique = (values: string[]) => Array.from(new Set(values.map(normalizeServer).filter(Boolean)));

function privateSubnet(host: string): string {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(host);
  if (!match) return '';
  const [a, b, c] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const isPrivate =
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31);
  return isPrivate ? `${a}.${b}.${c}` : '';
}

export async function probeServer(candidate: string, timeoutMs = HEALTH_TIMEOUT_MS): Promise<boolean> {
  const base = normalizeServer(candidate);
  if (!base) return false;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/api/health`, {
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data?.ok);
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function adoptServer(base: string): Promise<string> {
  const previous = getServerUrl();
  if (base !== previous) {
    // تغيير الخادم يلغي جلسة الجهاز السابقة كي لا تُرسل لدون خادم آخر.
    await clearDeviceToken();
    await saveServerUrl(base);
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${base}/api/mobile/config`, {
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    window.clearTimeout(timer);
    if (res.ok) {
      const info = await res.json().catch(() => null);
      if (info?.tunnel_url) await saveOfficeTunnelUrl(String(info.tunnel_url));
    }
  } catch {
    /* إعدادات النفق اختيارية — لا تُفشل الدخول */
  }
  return base;
}

function scanHosts(subnet: string): string[] {
  const preferred = [1, 2, 3, 10, 100, 101, 254];
  const rest = Array.from({ length: 254 }, (_, i) => i + 1).filter((n) => !preferred.includes(n));
  return [...preferred, ...rest].map((host) => `http://${subnet}.${host}:${SCAN_PORT}`);
}

async function scanLocalSubnets(onStatus?: (text: string) => void): Promise<string> {
  const savedHost = (() => {
    try {
      return new URL(getServerUrl()).hostname;
    } catch {
      return '';
    }
  })();
  const savedSubnet = privateSubnet(savedHost);
  const subnets = Array.from(
    new Set(
      [
        savedSubnet,
        '192.168.1',
        '192.168.0',
        '192.168.2',
        '10.0.0',
        '10.0.1',
        '172.16.0',
      ].filter(Boolean)
    )
  );
  const deadline = Date.now() + SCAN_DEADLINE_MS;
  onStatus?.('جارٍ البحث عن خادم المكتب في شبكة الواي فاي…');

  for (const subnet of subnets) {
    if (Date.now() > deadline) break;
    const hosts = scanHosts(subnet);
    let cursor = 0;
    let found = '';
    const worker = async () => {
      while (!found && Date.now() < deadline) {
        const index = cursor++;
        if (index >= hosts.length) return;
        if (await probeServer(hosts[index], 650)) {
          found = hosts[index];
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: 48 }, worker));
    if (found) return found;
  }
  return '';
}

async function runDiscovery(onStatus?: (text: string) => void): Promise<string> {
  const saved = getServerUrl();
  if (saved && (await probeServer(saved))) return adoptServer(saved);

  const mDNS = [
    'http://whb-lex.local:3000',
    'http://whb-legal.local:3000',
    'http://whb-lex.local',
  ];
  const quick = unique([
    BUILD_SERVER_URL,
    BUILD_TUNNEL_URL,
    getOfficeTunnelUrl(),
    saved,
    ...mDNS,
  ]);
  onStatus?.('جارٍ الاتصال بخادم المكتب…');
  const quickResults = await Promise.all(quick.map((base) => probeServer(base)));
  const quickMatch = quick.find((_, index) => quickResults[index]);
  if (quickMatch) return adoptServer(quickMatch);

  const localHost = typeof location !== 'undefined' ? location.hostname : '';
  const shouldScan = isNativeApp() || Boolean(privateSubnet(localHost));
  if (!shouldScan) return '';
  const found = await scanLocalSubnets(onStatus);
  if (found) return adoptServer(found);
  onStatus?.('تعذر العثور على خادم المكتب — يمكنك الدخول بوضع العمل دون إنترنت.');
  return '';
}

/** يكتشف الخادم مرة واحدة ويشارك الوعد بين شاشة الدخول وأي طلب متزامن. */
export function ensureOfficeServer(onStatus?: (text: string) => void): Promise<string> {
  if (!discovery) {
    discovery = runDiscovery(onStatus).finally(() => {
      discovery = null;
    });
  }
  return discovery;
}
