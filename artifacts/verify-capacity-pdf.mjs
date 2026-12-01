/**
 * تحقق أن صفة الموقّع وسند التمثيل يُطبعان فعلاً داخل PDF الفروز واستمارة التسليم.
 * يُبنى الملفان بنفس الدالة التي يستعملها الخادم، ثم يُستخرج النص من ToUnicode.
 */
import { writeFileSync } from 'node:fs';
import { buildEstatePdf } from '/workspace/chats/2caaaea279ec368f56131c52/worker/pdf-estate.js';

const heirs = [
  { id: 'h1', name: 'سعاد', signer_capacity: 'حاضر شخصيًا', capacity_basis: '' },
  { id: 'h2', name: 'فهد', signer_capacity: 'وكيل', capacity_basis: 'وكالة رقم 55/2026' },
];
const rows = [
  { heir_id: 'h1', name: 'سعاد', relation: 'wife', share: 3, percent: 50, amount: 600000 },
  { heir_id: 'h2', name: 'فهد', relation: 'son', share: 3, percent: 50, amount: 600000 },
];
const data = {
  case: { case_no: 'EST-TEST-2026', subject: 'تركة اختبار', deceased: 'المورث', death_date: '2026-01-01' },
  heirs,
  assets: [
    {
      title: 'بيت',
      location: 'صنعاء',
      kind: 'عقار',
      area: 100,
      unit: 'متر مربع',
      value: 1200000,
      plot_no: '120',
      boundary_north: 'شارع',
      boundary_south: 'جار',
      boundary_east: 'مالك',
      boundary_west: 'مالك',
    },
  ],
  liabilities: [],
  inheritance: {
    valid: true,
    status: 'مكتملة',
    rows,
    totals: { shares_total: 6, amount: 1200000, debts: 0 },
  },
  distributions: {
    delivery: {
      payload: {
        allocations: [
          { name: 'سعاد', percent: 50, share: 3, amount: 600000, allocation: 'بيت', area_sqm: 50 },
          { name: 'فهد', percent: 50, share: 3, amount: 600000, allocation: 'بيت', area_sqm: 50 },
        ],
      },
    },
  },
};
const office = {
  name: 'مكتب وهب للاستشارات القانونية',
  lawyer: 'المحامي',
  phone: '000000000',
  address: 'صنعاء',
  license: '123',
  email: 'x@example.com',
};
const stamp = { version: 1, ref: 'EST-TEST-2026-FARZ', dateGreg: '2026-11-30', dateHijri: '1448/06/20', contentHash: 'a'.repeat(64) };


/** يستخرج النص من PDF المبني بمولّد المشروع (Identity-H + ToUnicode) */
function extractText(buf) {
  const s = buf.toString('latin1');
  const map = new Map();
  for (const m of s.matchAll(/<([0-9a-fA-F]{4})> <([0-9a-fA-F]{4,6})>/g)) {
    map.set(parseInt(m[1], 16), parseInt(m[2], 16));
  }
  let out = '';
  for (const m of s.matchAll(/<([0-9a-fA-F]+)>\s*Tj/g)) {
    const hex = m[1];
    let line = '';
    for (let i = 0; i + 4 <= hex.length; i += 4) {
      const code = map.get(parseInt(hex.slice(i, i + 4), 16));
      if (code) line += String.fromCodePoint(code);
    }
    out += line + '\n';
  }
  return out;
}

const normalize = (text) => text.normalize('NFKC');

for (const kind of ['farz', 'delivery']) {
  const bytes = await buildEstatePdf({ data, kind, heir: '', office, stamp });
  writeFileSync(`/tmp/capacity-${kind}.pdf`, bytes);
  const text = extractText(bytes);
  const lines = normalize(text).split('\n');
  const hits = lines.filter((l) => l.includes('الصفة') || l.includes('سند التمثيل'));
  console.log(`— ${kind}: ${bytes.length} بايت · أسطر مطابقة: ${hits.length}`);
  for (const h of hits) console.log('   ', h.trim());
  const reversed = lines.map((l) => normalize(l).split('').reverse().join(''));
  const hitRev = reversed.filter((l) => l.includes('الصفة') || l.includes('سند التمثيل'));
  console.log(`    بعد عكس ترتيب العرض: ${hitRev.length}`);
  for (const h of hitRev.slice(0, 4)) console.log('   ', h.trim());
}
