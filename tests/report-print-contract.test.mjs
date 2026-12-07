/**
 * عقد طباعة التقارير: المُرحّل المشترك، تكرار رأس الجدول، وترقيم الصفحات.
 *
 * التشغيل: node --test tests/report-print-contract.test.mjs
 *
 * لا يحتاج متصفحًا: يُبنى HTML التقرير الحقيقي عبر printReport، ثم يُشغَّل
 * نصّ الترحيل المشترك نفسه (shared/letterhead-theme.js) داخل هيكل DOM مصغّر
 * يقيس ارتفاع الصفحة بوحدات، فيُتحقق من الانقسام الفعلي لا من نص الكود فقط.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { printReport } from '../worker/reports-extra.js';
import { paginateScript } from '../shared/letterhead-theme.js';
import { paginateScript as workerPaginateScript } from '../worker/letterhead.js';

const office = {
  name: 'مكتب النور للمحاماة',
  nameEn: 'Al Noor Law Firm',
  specialty: 'للمحاماة والاستشارات القانونية',
  address: 'صنعاء — شارع القصر',
  phone: '777000111',
  mobile: '733444555',
  email: 'info@noor-law.ye',
  template: 'royal',
};

function sampleReport(rows = 200) {
  return {
    key: 'aging',
    title: 'أعمار الديون والأتعاب المتأخرة',
    description: 'تقرير اختباري لعقد الطباعة',
    generated_at: '2026-12-06T09:00:00.000Z',
    today: '2026-12-06',
    filters: { from: '2026-01-01', to: '2026-12-06', currency_name: 'الكل', lawyer_name: 'الكل', window: 7 },
    summary: [
      { label: 'إجمالي المتبقي', value: 1234567, format: 'money', currency: 'YER' },
      { label: 'عدد البنود', value: rows, format: 'int' },
    ],
    sections: [
      {
        key: 'details',
        title: 'تفاصيل الأعمار',
        columns: [
          { key: 'client', label: 'الموكل' },
          { key: 'invoice', label: 'الفاتورة' },
          { key: 'due_date', label: 'تاريخ الاستحقاق' },
          { key: 'days', label: 'الأيام', align: 'center' },
          { key: 'remaining', label: 'المتبقي', format: 'money' },
        ],
        rows: Array.from({ length: rows }, (_, i) => ({
          record_id: `inv-${i + 1}`,
          client: `موكل رقم ${i + 1}`,
          invoice: `INV-${String(i + 1).padStart(4, '0')}`,
          due_date: '2026-05-01',
          currency: 'YER',
          days: 30 + (i % 60),
          remaining: 1000 + i,
        })),
      },
      {
        key: 'totals',
        title: 'الإجمالي حسب الفئة',
        columns: [
          { key: 'bucket', label: 'الفئة' },
          { key: 'total', label: 'الإجمالي', format: 'money' },
        ],
        rows: [{ bucket: '0–30 يومًا', currency: 'YER', total: 5000 }],
      },
    ],
    notes: ['هذا تقرير اختباري لعقد الطباعة.'],
  };
}

/* ------------------------------------------------------------------ */
/* هيكل DOM مصغّر: يكفي ما يستخدمه نصّ الترحيل المشترك فقط            */
/* ------------------------------------------------------------------ */

const PAGE_CAPACITY = 300; // ارتفاع المتن في «صفحة» واحدة، بوحدات صفوف التقارير
const VOID_TAGS = new Set(['meta', 'br', 'hr', 'img', 'link', 'input', 'source']);

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.data = String(text);
    this.parentNode = null;
    this.childNodes = [];
  }
  get textContent() {
    return this.data;
  }
  set textContent(value) {
    this.data = String(value);
  }
  cloneNode() {
    return new FakeText(this.data);
  }
}

function heightOf(el) {
  const tag = el.tagName;
  const kids = el.childNodes.filter((node) => node.nodeType === 1);
  if (tag === 'TR') return 14;
  if (tag === 'H1' || tag === 'H3') return 22;
  if (tag === 'HEADER') return 55;
  if (tag === 'FOOTER') return 40;
  if (!kids.length) return 20;
  return kids.reduce((sum, kid) => sum + heightOf(kid), 0);
}

class FakeEl {
  constructor(tag, attrs = {}) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.attributes = { ...attrs };
    this.childNodes = [];
    this.parentNode = null;
    this.dataset = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('data-')) {
        this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      }
    }
  }
  get className() {
    return this.attributes.class || '';
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index > -1) {
      this.childNodes.splice(index, 1);
      node.parentNode = null;
    }
    return node;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get textContent() {
    return this.childNodes.map((node) => node.textContent).join('');
  }
  set textContent(value) {
    this.childNodes = [];
    if (value !== '') this.appendChild(new FakeText(value));
  }
  cloneNode(deep) {
    const copy = new FakeEl(this.tagName, this.attributes);
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  querySelector(selector) {
    return selectAll(this, selector)[0] || null;
  }
  querySelectorAll(selector) {
    return selectAll(this, selector);
  }
  get scrollHeight() {
    return heightOf(this);
  }
  get clientHeight() {
    return /(^|\s)(flow|doc-body)(\s|$)/.test(this.className) ? PAGE_CAPACITY : this.scrollHeight;
  }
}

function matchesCompound(el, compound) {
  const parts = compound.match(/[.#]?[A-Za-z0-9_-]+/g) || [];
  if (!parts.length) return false;
  return parts.every((part) => {
    if (part[0] === '.') return el.className.split(/\s+/).includes(part.slice(1));
    if (part[0] === '#') return el.getAttribute('id') === part.slice(1);
    return el.tagName === part.toUpperCase();
  });
}

function matchesChain(el, chain) {
  if (!matchesCompound(el, chain[chain.length - 1])) return false;
  let index = chain.length - 2;
  let node = el.parentNode;
  while (index >= 0) {
    if (!node || node.nodeType !== 1) return false;
    if (matchesCompound(node, chain[index])) index -= 1;
    node = node.parentNode;
  }
  return true;
}

function descendants(root) {
  const found = [];
  const visit = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType !== 1) continue;
      found.push(child);
      visit(child);
    }
  };
  visit(root);
  return found;
}

function selectAll(root, selector) {
  const chains = selector.split(',').map((part) => part.trim().split(/\s+/));
  return descendants(root).filter((el) => chains.some((chain) => matchesChain(el, chain)));
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

function decodeEntities(text) {
  return text.replace(/&(?:amp|lt|gt|quot|#39);/g, (match) => ENTITIES[match]);
}

function parseAttributes(source) {
  const attrs = {};
  const pattern = /([A-Za-z0-9_:.-]+)(?:\s*=\s*"([^"]*)")?/g;
  let match;
  while ((match = pattern.exec(source))) attrs[match[1]] = match[2] ?? '';
  return attrs;
}

/** يبني شجرة DOM من HTML التقرير (بعد إسقاط style/script لأنهما لا يدخلان الترحيل) */
function parseHtml(html) {
  const root = new FakeEl('#document');
  const stack = [root];
  const tokens = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').match(/<[^>]+>|[^<]+/g) || [];
  for (const token of tokens) {
    if (token.startsWith('</')) {
      const tag = token.slice(2, -1).trim().toUpperCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (token.startsWith('<!')) continue;
    if (token.startsWith('<')) {
      const match = /^<([A-Za-z0-9-]+)([\s\S]*?)\/?>$/.exec(token);
      if (!match) continue;
      const tag = match[1].toLowerCase();
      const el = new FakeEl(tag, parseAttributes(match[2]));
      stack[stack.length - 1].appendChild(el);
      if (!VOID_TAGS.has(tag) && !token.endsWith('/>')) stack.push(el);
      continue;
    }
    if (token.trim()) stack[stack.length - 1].appendChild(new FakeText(decodeEntities(token)));
  }
  const doc = stack[0];
  doc.body = doc.querySelector('body');
  return doc;
}

/** يشغّل نصّ الترحيل المشترك كما يشغّله المتصفح (readyState=complete) */
function paginate(html) {
  const document = parseHtml(html);
  document.readyState = 'complete';
  document.addEventListener = () => {};
  const window = { print() {}, addEventListener: () => {} };
  new Function('document', 'window', paginateScript)(document, window);
  return document;
}

const arabic = (value) => String(value).replace(/[0-9]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);

/* ------------------------------------------------------------------ */
/* الاختبارات                                                          */
/* ------------------------------------------------------------------ */

test('عقد الطباعة: صفحة التقرير تحمل المُرحّل المشترك نفسه مرة واحدة', () => {
  const html = printReport(sampleReport(30), office);

  assert.equal(workerPaginateScript, paginateScript, 'مُرحّل التقارير يجب أن يكون نفس مُرحّل المستندات');
  assert.ok(html.includes(paginateScript), 'صفحة التقرير لا تُضمّن المُرحّل المشترك');
  assert.equal(
    (html.match(/document\.body\.dataset\.paginated/g) || []).length,
    (paginateScript.match(/document\.body\.dataset\.paginated/g) || []).length,
    'يجب ألا يوجد مُرحّل ثانٍ مضمّن في صفحة التقرير'
  );
  assert.equal((html.match(/<script>/g) || []).length, 1, 'سكربت واحد فقط في صفحة الطباعة');
});

test('عقد الطباعة: كل قسم جدول برأس thead واحد وجسم tbody وعلامة تقسيم الجداول', () => {
  const report = sampleReport(12);
  const html = printReport(report, office);

  assert.match(html, /<div class="sheet report" data-split-tables="1">/, 'علامة تقسيم الجداول غائبة');
  assert.match(html, /<div class="flow">/, 'متن الترحيل .flow غائب');

  for (const section of report.sections) {
    const block = new RegExp(`<section class="report-section"><h3>${section.title}</h3>[\\s\\S]*?</section>`).exec(html);
    assert.ok(block, `قسم ${section.title} غير موجود`);
    assert.equal((block[0].match(/<thead>/g) || []).length, 1, `رأس جدول ${section.title}`);
    assert.equal((block[0].match(/<tbody>/g) || []).length, 1, `جسم جدول ${section.title}`);
    const headerCells = (block[0].match(/<th(\s[^>]*)?>/g) || []).length;
    assert.equal(headerCells, section.columns.length, `عدد أعمدة ${section.title}`);
    // الرأس قبل الجسم: هو ما يعيده المُرحّل في كل صفحة عند التقسيم
    assert.ok(block[0].indexOf('<thead>') < block[0].indexOf('<tbody>'), `ترتيب رأس وجسم ${section.title}`);
  }
});

test('عقد الطباعة: التذييل يحمل خانات ترقيم الصفحات وزر الطباعة بلا onclick', () => {
  const html = printReport(sampleReport(3), office);
  assert.match(html, /الصفحة <span class="pn">١<\/span> من <span class="pt">١<\/span>/, 'خانات الترقيم غائبة');
  assert.match(html, /<button data-print type="button">/, 'زر الطباعة لا يستخدم data-print');
  assert.doesNotMatch(html, /onclick=/i, 'لا أوامر سكربت مضمّنة في أزرار الطباعة');
});

test('عقد الطباعة: الترحيل يقسّم الصفوف ويُعيد رأس الجدول ويُرقّم الصفحات', () => {
  const report = sampleReport(200);
  const html = printReport(report, office);
  const document = paginate(html);

  const pages = document.body.querySelectorAll('.sheet.report');
  assert.ok(pages.length > 1, `يجب أن يتوزع التقرير الكبير على أكثر من صفحة (الصفحات: ${pages.length})`);
  assert.equal(document.body.dataset.pages, String(pages.length));

  const originals = document.body.querySelectorAll('tbody tr').length;
  const expectedRows = report.sections.reduce((sum, part) => sum + part.rows.length, 0);
  assert.equal(originals, expectedRows, 'عدد الصفوف قبل الترحيل');

  const columnCounts = new Map(report.sections.map((part) => [part.title, part.columns.length]));
  const seenRows = [];
  pages.forEach((page, index) => {
    const flow = page.querySelector('.flow');
    assert.ok(flow.childNodes.length > 0, `الصفحة ${index + 1} فارغة`);
    assert.ok(
      flow.scrollHeight - flow.clientHeight <= 2,
      `الصفحة ${index + 1} تتجاوز ارتفاع الصفحة (${flow.scrollHeight} > ${flow.clientHeight})`
    );

    // رأس الجدول يعود في كل صفحة: لكل جدول thead بخلايا الرأس نفسها
    const tables = page.querySelectorAll('table');
    assert.ok(tables.length > 0, `الصفحة ${index + 1} بلا جداول`);
    for (const table of tables) {
      const thead = table.querySelector('thead');
      assert.ok(thead, `جدول في الصفحة ${index + 1} بلا رأس thead`);
      const head = table.parentNode.querySelector('h3').textContent.replace(/ \(تابع [٠-٩]+\)$/, '');
      const section = columnCounts.get(head);
      assert.ok(section, `قسم غير معروف في الصفحة ${index + 1}: ${head}`);
      assert.equal(thead.querySelectorAll('th').length, section, `أعمدة رأس «${head}» في الصفحة ${index + 1}`);
    }

    // الترقيم متسلسل بالعربية
    assert.equal(page.querySelector('.pn').textContent, arabic(index + 1), `رقم الصفحة ${index + 1}`);
    assert.equal(page.querySelector('.pt').textContent, arabic(pages.length), 'عدد الصفحات في التذييل');

    for (const cell of page.querySelectorAll('tbody td')) {
      if (cell.textContent.startsWith('موكل رقم')) seenRows.push(cell.textContent);
    }
  });

  // كل صف ظهر مرة واحدة بالضبط بعد الانقسام
  assert.equal(seenRows.length, 200, 'عدد صفوف البيانات عبر الصفحات');
  assert.equal(new Set(seenRows).size, 200, 'تكرار صف أو فقدانه أثناء الترحيل');

  // الأقسام التابعة تُعلَّم وتُبقي عنوانها
  assert.ok(
    pages.some((page) => page.querySelectorAll('h3').some((head) => /\(تابع [٠-٩]+\)/.test(head.textContent))),
    'الصفحات التابعة لا تحمل عنوان القسم مع (تابع مرقّم)'
  );
});

test('عقد الطباعة: وسوم استمرارية أقسام الترحيل مرقّمة بلا تكرار', () => {
  const base = sampleReport(200);
  const second = {
    key: 'party',
    title: 'الأطراف والتوزيع',
    columns: [
      { key: 'bucket', label: 'الفئة' },
      { key: 'total', label: 'الإجمالي', format: 'money' },
    ],
    rows: Array.from({ length: 30 }, (_, index) => ({ bucket: `فئة رقم ${index + 1}`, total: 100 + index })),
  };
  const report = { ...base, sections: [base.sections[0], second] };
  const document = paginate(printReport(report, office));

  const pages = document.body.querySelectorAll('.sheet.report');
  assert.ok(pages.length > 2, `التقرير يمتد على عدة صفحات (${pages.length})`);

  const labels = pages.flatMap((page) =>
    page.querySelectorAll('h3').map((head) => head.textContent.trim())
  );
  assert.ok(labels.length > report.sections.length, `توجد أجزاء استمرارية لتُرّقم: ${JSON.stringify(labels)}`);
  assert.equal(new Set(labels).size, labels.length, `لا وسم مكرر في التقرير: ${JSON.stringify(labels)}`);
  assert.ok(
    !labels.some((label) => /\(تابع\)$/.test(label)),
    `لا وسم استمرارية غير مرقّم: ${JSON.stringify(labels)}`
  );

  for (const section of report.sections) {
    const sequence = labels.filter((label) => label.startsWith(section.title));
    assert.equal(sequence[0], section.title, `الجزء الأول بلا وسم: ${section.title}`);
    sequence.slice(1).forEach((label, index) => {
      const match = new RegExp(`^${section.title} \\(تابع ([٠-٩]+)\\)$`).exec(label);
      assert.ok(match, `وسم استمرارية بالصيغة المرقّمة: ${label}`);
      assert.equal(
        Number([...match[1]].map((digit) => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)).join('')),
        index + 2,
        `ترقيم متسلسل بلا فجوة في «${section.title}»: ${sequence.join(' | ')}`
      );
    });
  }

  /* الصفوف كلها باقية مرة واحدة بالرغم من الأجزاء المرقّمة */
  const rows = [];
  for (const cell of document.body.querySelectorAll('tbody td')) {
    if (cell.textContent.startsWith('موكل رقم') || cell.textContent.startsWith('فئة رقم')) {
      rows.push(cell.textContent);
    }
  }
  assert.equal(rows.length, 230, 'كل صفوف القسمين موجودة بعد الترحيل');
  assert.equal(new Set(rows).size, 230, 'لا تكرار ولا فقدان في الصفوف');
});
