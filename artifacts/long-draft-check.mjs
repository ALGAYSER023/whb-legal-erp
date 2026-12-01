import fs from 'node:fs';

const BASE = 'http://127.0.0.1:3004';
const jar = fs.readFileSync('/tmp/whb-dev/jar.txt', 'utf8');
const session = jar.match(/whb_session\t(\S+)/)[1];
const headers = {
  'Content-Type': 'application/json',
  Origin: BASE,
  Cookie: `whb_session=${session}`,
};

const TAIL = 'خاتمة المذكرة — آخر سطر في المستند الطويل ولا يجوز أن يُقصّ.';
function memo(extra = 0) {
  const rows = [];
  for (let i = 1; i <= 2400 + extra; i++) {
    rows.push(
      `<p style="text-align:justify"><strong>البند ${i}:</strong> حيث إن المادة (${i}) من القانون المدني تنص على أن العقد شريعة المتعاقدين، ولا يجوز نقضه ولا تعديله إلا باتفاق الطرفين أو للأسباب التي يقررها القانون، وقد استقر قضاء النقض على ذلك.</p>`
    );
  }
  rows.push(`<p>${TAIL}</p>`);
  return rows.join('\n');
}

const body = memo();
console.log('sample chars:', body.length);

const created = await fetch(`${BASE}/api/drafts`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ kind: 'مذكرة دفاع', title: 'مذكرة طويلة — اختبار الحفظ', body }),
});
const createdJson = await created.json();
if (!created.ok) throw new Error(`create ${created.status}: ${JSON.stringify(createdJson)}`);
const id = createdJson.item.id;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) process.exitCode = 1;
};
check('create keeps full body', createdJson.item.body.length === body.length, `${createdJson.item.body.length} vs ${body.length}`);

const got = await (await fetch(`${BASE}/api/drafts/${id}`, { headers })).json();
check('read-back keeps full body', got.item.body.length === body.length, `${got.item.body.length}`);
check('read-back keeps last line', got.item.body.includes(TAIL));

const printed = await fetch(`${BASE}/api/drafts/${id}/print`, { headers });
const printedHtml = await printed.text();
check('print keeps last line', printedHtml.includes(TAIL), `${printedHtml.length} chars`);
check('print keeps first binding', printedHtml.includes('البند 1:'));

const docx = await fetch(`${BASE}/api/drafts/${id}/docx`, { headers });
const docxBytes = new Uint8Array(await docx.arrayBuffer());
const { default: unzipper } = await import('unzipper');
const zip = await unzipper.Open.buffer(Buffer.from(docxBytes));
const docXml = (await zip.files.find((f) => f.path === 'word/document.xml').buffer()).toString('utf8');
check(
  'docx contains full body',
  docx.ok && docXml.includes(TAIL) && docXml.includes('البند 2400:') && (docXml.match(/<w:p>/g) || []).length > 2400,
  `${docxBytes.length} bytes, ${(docXml.match(/<w:p>/g) || []).length} paragraphs`
);

const grown = memo(200);
const put = await fetch(`${BASE}/api/drafts/${id}`, {
  method: 'PUT',
  headers,
  body: JSON.stringify({ body: grown }),
});
const putJson = await put.json();
check('update accepts longer body', put.ok && putJson.item.body.length === grown.length, `${putJson.item?.body?.length}`);
const got2 = await (await fetch(`${BASE}/api/drafts/${id}`, { headers })).json();
check('update persisted without truncation', got2.item.body.length === grown.length && got2.item.body.includes(TAIL));

const huge = 'ن'.repeat(2_000_001);
const rejected = await fetch(`${BASE}/api/drafts`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ kind: 'مذكرة دفاع', title: 'تجاوز الحد', body: huge }),
});
const rejectedJson = await rejected.json();
check('over-limit rejected explicitly (not sliced)', rejected.status === 413 && /الحد المسموح/.test(rejectedJson.error || ''), `${rejected.status} ${rejectedJson.error}`);

await fetch(`${BASE}/api/drafts/${id}`, { method: 'DELETE', headers }).catch(() => {});
console.log(process.exitCode ? 'RESULT: FAIL' : 'RESULT: PASS');
