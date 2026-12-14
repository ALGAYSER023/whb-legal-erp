/**
 * نموذج المحضر الورقي الهجين — مصدر واحد لقضايا التحكيم وقضايا التركات.
 *
 * يُطبع على ورق A4 بعدد صفحات يختاره السكرتير (2 أو 3 أو 4 افتراضيًا)، وتحمل
 * كل صفحة ترويسة المكتب وتذييله وترقيمها «الصفحة ن من م». الصفحة الأولى تحمل
 * بيانات الجلسة والأطراف والهيئة، والوسطى أسطر كتابة يدوية، والأخيرة خانات
 * توقيع (الأطراف الحاضرون، الهيئة/عدول القسمة، أمين السر).
 *
 * عند كثرة الأطراف أو الأعضاء تُنقل خانات التوقيع إلى صفحة/صفحات مستقلة
 * تُضاف بعد صفحات الكتابة، وتُقسَّم جداول الأطراف على صفحات بيانات إضافية
 * تُدرج قبل صفحات الكتابة، فلا تُقصّ أي خانة أو اسم ولا تلتصق بحافة الورقة.
 * لا يوجد اسم مكتب ثابت هنا: كل البيانات تُشتق من ترويسة المكتب في الإعدادات.
 */

import {
  letterheadCss,
  letterheadHeaderHtml,
  letterheadFooterHtml,
  normalizeOffice,
} from './letterhead-theme.js';
import { normalizeMinutePages } from './minute-pages.js';
import { minuteQrPayload, minuteQrSvg, signatureManifest } from './minute-integrity.js';

const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/**
 * «يوم وتاريخ الجلسة» كما يُطبع في صدر المحضر: اسم اليوم ثم التاريخ الميلادي.
 * يُرجع النص كما هو إذا لم يكن بصيغة YYYY-MM-DD.
 */
export function minuteDateText(value) {
  const raw = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return raw;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return raw;
  return `${AR_DAYS[date.getUTCDay()]} ${raw.slice(0, 10)}`;
}

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * سعة صفحة التوقيعات بوحدات ارتفاع تقديرية: الاسم القصير وحدة واحدة، وكل
 * سطر التفاف إضافي وحدة أخرى. الميزانية 8 وحدات تترك هامشًا أمانًا داخل A4
 * حتى مع الأسماء الطويلة، فتُضاف صفحة توقيعات بدل قصّ أي خانة.
 */
/** ما دام مجموع الأسماء والوحدات في هذا الحد تبقى التوقيعات في آخر صفحة كتابة */
const INLINE_SIGNATURE_ROWS = 5;
const INLINE_SIGNATURE_UNITS = 6;

/** تقدير ارتفاع الاسم: 38 حرفًا عربيًا في السطر الواحد داخل عمود التوقيع */
function nameUnits(name) {
  return 1 + Math.max(0, Math.ceil(String(name || '').length / 38) - 1);
}

/** أسطر الكتابة اليدوية في كل صفحة قبل أن يتمدد الخط ليملأ الورقة */
function linesFor(pageIndex, total) {
  if (total === 1) return 7;
  if (pageIndex === 0) return 9;
  if (pageIndex === total - 1) return 8;
  return 15;
}

function ruled(count) {
  return `<div class="ruled">${Array.from({ length: count }, () => '<div class="line"></div>').join('')}</div>`;
}

function infoTable(rows) {
  const clean = (rows || []).filter(([, value]) => String(value ?? '').trim());
  if (!clean.length) return '';
  return `<table class="kv min-kv">${clean
    .map(([label, value]) => `<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`)
    .join('')}</table>`;
}

function cleanGroups(groups) {
  return (groups || [])
    .map((g) => ({
      label: String(g?.label || '').trim(),
      names: (g?.names || []).map((n) => String(n || '').trim()).filter(Boolean),
    }))
    .filter((g) => g.label && g.names.length);
}

/** سطر توقيع لكل اسم: الاسم فوق سطر منقّط، ويُخفى الاسم على النموذج الجاهز */
function signatureRowsHtml(names, hideNames = false) {
  return names
    .map(
      (name) =>
        `<div class="sig-row"><span class="sig-name">${hideNames ? '' : esc(name)}</span><span class="sig-space"></span></div>`
    )
    .join('');
}

/**
 * خانة توقيع: عنوان المجموعة (صفة الموقّعين) ثم أسطر أسمائها.
 * groups = [{ label, names: [] }]
 */
function signatureGroupHtml(group, hideNames = false) {
  return `<div class="sig-group">
        <div class="sig-label">${esc(group.label)}</div>
        ${signatureRowsHtml(group.names, hideNames)}
      </div>`;
}

/**
 * خانات التوقيع أسفل آخر صفحة كتابة كما في نموذج المحكمة: ثلاثة أعمدة
 * (الأطراف، الهيئة/القسمة، أمين السر) بلا إطار، اسم الموقّع فوق سطر منقّط.
 */
function signatureForm(groups, hideNames = false) {
  const clean = cleanGroups(groups);
  if (!clean.length) return '';
  return `<div class="min-sign-form">${clean
    .map(
      (group) => `<div class="sig-box">
        <div class="sig-label">${esc(group.label)}:</div>
        ${signatureRowsHtml(group.names, hideNames)}
      </div>`
    )
    .join('')}</div>`;
}

/**
 * توزيع أسماء التوقيع على صفحات بميزانية ارتفاع لا بمجرد عدد الأسماء، فلا
 * يتجاوز المحتوى الورقة. تُقسَّم المجموعة الطويلة بين صفحتين بوسم «(تابع)».
 */
/**
 * ارتفاع خانة توقيع واحدة بالبكسل، مقاسًا في Chromium: 4 أسماء قصيرة = 287px،
 * و4 أسماء ملتفة سطرين = 343px؛ أي 35px للخانة و63px لكل اسم، ويُزاد 14px
 * عن كل سطر التفاف إضافي. 68px سابقًا كانت تهبط بالخانة 10% فتُحشى خانتان
 * في عمود واحد فتقتطعان أسفل الورقة.
 */
const SIGNATURE_CELL_MAX_UNITS = 8;
/* حد الأسماء في الخانة: خانة بأربعة أسماء تبقى مع خانتين أخريين داخل العمود */
const SIGNATURE_CELL_MAX_NAMES = 4;
const SIGNATURE_COLUMN_HEIGHT_PX = 640;
const SIGNATURE_COLUMN_GAP_PX = 8;
/* سقف ارتفاع الخانة: نصف العمود تقريبًا، فيتسع عمودان لخانتين أو ثلاث
   وتُملأ الصفحة بدل خانة واحدة طويلة تترك بقية العمود فارغة. */
const SIGNATURE_CELL_TARGET_PX = 312;
/* 45 حرفًا في سطر الاسم: القياس الفعلي أن 47 و58 حرفًا تلتف سطرين، و5 أحرف سطرًا واحدًا */
const SIGNATURE_NAME_CHARS_PER_LINE = 45;
const SIGNATURE_CELL_BASE_PX = 35;
const SIGNATURE_ROW_BASE_PX = 49;
const SIGNATURE_NAME_LINE_PX = 14;
const signatureNameLines = (name) =>
  Math.max(1, Math.ceil(String(name || '').trim().length / SIGNATURE_NAME_CHARS_PER_LINE));
/* صف الاسم = 49px لمحتوى السطر ومساحة التوقيع، + 14px لكل سطر نص */
const signatureCellHeight = (chunk) =>
  SIGNATURE_CELL_BASE_PX +
  chunk.names.reduce((sum, name) => sum + SIGNATURE_ROW_BASE_PX + signatureNameLines(name) * SIGNATURE_NAME_LINE_PX, 0);

/** يُقسَّم الجزء الطويل إلى جزأين متساويين حتى لا يتجاوز سقف الخانة */
function splitSignatureChunk(chunk) {
  if (signatureCellHeight(chunk) <= SIGNATURE_CELL_TARGET_PX || chunk.names.length < 2) return [chunk];
  const middle = Math.ceil(chunk.names.length / 2);
  const first = { ...chunk, names: chunk.names.slice(0, middle) };
  const second = { ...chunk, names: chunk.names.slice(middle) };
  first.units = first.names.reduce((sum, name) => sum + nameUnits(name), 0);
  second.units = second.names.reduce((sum, name) => sum + nameUnits(name), 0);
  return [...splitSignatureChunk(first), ...splitSignatureChunk(second)];
}

const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const arabicNumber = (value) =>
  String(value)
    .split('')
    .map((digit) => AR_DIGITS[Number(digit)] ?? digit)
    .join('');

/**
 * ترقيم أجزاء المجموعة بعد التوزيع النهائي: الجزء الأول بلا وسم، وما بعده
 * «(تابع ٢)» و«(تابع ٣)»… فلا يتكرر وسم متطابق مرتين في المحضر.
 */
function labelSignatureChunks(pages) {
  const parts = new Map();
  for (const page of pages) {
    for (const column of page.columns) {
      for (const chunk of column) {
        const part = (parts.get(chunk.group) || 0) + 1;
        parts.set(chunk.group, part);
        chunk.label = part === 1 ? chunk.baseLabel : `${chunk.baseLabel} (تابع ${arabicNumber(part)})`;
      }
    }
  }
  return pages;
}

function signatureChunks(groups) {
  const chunks = [];
  cleanGroups(groups).forEach((group, groupIndex) => {
    let names = [];
    let units = 0;
    const closeChunk = () => {
      if (!names.length) return;
      chunks.push({ group: groupIndex, baseLabel: group.label, names, units });
      names = [];
      units = 0;
    };
    for (const name of group.names) {
      const nameCost = nameUnits(name);
      if (names.length >= SIGNATURE_CELL_MAX_NAMES || (names.length && units + nameCost > SIGNATURE_CELL_MAX_UNITS)) {
        closeChunk();
      }
      names.push(name);
      units += nameCost;
    }
    closeChunk();
  });
  return chunks.flatMap(splitSignatureChunk);
}

/**
 * توزيع خانات التوقيع على صفحات ذات عمودين صريحين: تعبئة العمود الأقصر أولاً
 * حتى تمتلئ الصفحة بالعمودين قبل الانتقال لصفحة جديدة، ولا يُقسَم أي اسم.
 * تعيد صفحات بشكل { columns: [[مجموعات],[مجموعات]] }.
 */
function addSignatureChunk(page, chunk) {
  const height = signatureCellHeight(chunk);
  /* ملء متسلسل: العمود الأيمن ثم الأيسر، فلا تتقافز أسماء المجموعة بين العمودين */
  for (const column of [0, 1]) {
    const used = page.columns[column].length ? SIGNATURE_COLUMN_GAP_PX : 0;
    if (page.heights[column] + used + height <= SIGNATURE_COLUMN_HEIGHT_PX) {
      page.columns[column].push(chunk);
      page.heights[column] += used + height;
      return true;
    }
  }
  return false;
}

const namesInSignaturePage = (page) =>
  page.columns.reduce(
    (total, column) => total + column.reduce((sum, chunk) => sum + chunk.names.length, 0),
    0
  );

function signaturePageFromChunks(chunks) {
  const page = { columns: [[], []], heights: [0, 0] };
  for (const chunk of chunks) addSignatureChunk(page, chunk);
  /* إن بقيت الصفحة بعمود واحد فقط، يُنقل آخر جزء أو يُقسم الجزء الوحيد
     على العمودين، فلا تبقى خانة وحيدة في عمود من صفحة ذات عمودين. */
  if (!page.columns[1].length) {
    if (page.columns[0].length > 1) {
      const moved = page.columns[0].pop();
      page.columns[1].push(moved);
      const movedHeight = signatureCellHeight(moved);
      page.heights[0] -= SIGNATURE_COLUMN_GAP_PX + movedHeight;
      page.heights[1] = movedHeight;
    } else if (page.columns[0].length === 1 && page.columns[0][0].names.length > 1) {
      const chunk = page.columns[0][0];
      const middle = Math.ceil(chunk.names.length / 2);
      const first = { ...chunk, names: chunk.names.slice(0, middle) };
      const second = { ...chunk, names: chunk.names.slice(middle) };
      first.units = first.names.reduce((sum, name) => sum + nameUnits(name), 0);
      second.units = second.names.reduce((sum, name) => sum + nameUnits(name), 0);
      page.columns = [[first], [second]];
      page.heights = [signatureCellHeight(first), signatureCellHeight(second)];
    }
  }
  return page;
}

/**
 * توزيع خانات التوقيع على صفحات ذات عمودين صريحين. تُبنى الصفحات بالسعة،
 * ثم تُوازَن الصفحات المتجاورة في عدد الأسماء حتى لا تبقى أخيرة خفيفة
 * (مثل 4 أسماء مقابل 16)، مع بقاء ترتيب الأسماء.
 */
function signaturePages(groups) {
  const chunks = signatureChunks(groups);
  if (!chunks.length) return [];
  const lists = [];
  let current = [];
  let page = { columns: [[], []], heights: [0, 0] };
  for (const chunk of chunks) {
    if (!addSignatureChunk(page, chunk)) {
      lists.push(current);
      current = [];
      page = { columns: [[], []], heights: [0, 0] };
      addSignatureChunk(page, chunk);
    }
    current.push(chunk);
  }
  lists.push(current);

  const layout = (list) => signaturePageFromChunks(list);
  const fits = (list) => namesInSignaturePage(layout(list)) === list.reduce((sum, chunk) => sum + chunk.names.length, 0);

  for (let index = lists.length - 1; index > 0; index -= 1) {
    let previous = lists[index - 1];
    let currentList = lists[index];
    while (previous.length > 1) {
      const moved = previous[previous.length - 1];
      const currentNames = currentList.reduce((sum, chunk) => sum + chunk.names.length, 0);
      const previousNames = previous.reduce((sum, chunk) => sum + chunk.names.length, 0);
      /* لا يُنقل جزء إن كان سيقلب الخفة إلى الصفحة السابقة أو لن يتسع */
      if (currentNames + 2 * moved.names.length > previousNames) break;
      const candidate = [moved, ...currentList];
      if (!fits(candidate)) break;
      previous.pop();
      currentList = candidate;
    }
    lists[index - 1] = previous;
    lists[index] = currentList;
  }

  return labelSignatureChunks(lists.map(layout));
}

function signatureColumnsHtml(columns, hideNames = false) {
  const column = (groups) => `<div class="sig-col">${groups
    .map((group) => signatureGroupHtml(group, hideNames))
    .join('')}</div>`;
  return `<div class="min-sign">${column(columns[0])}${column(columns[1])}</div>`;
}

/**
 * ميزانية صفحات الأطراف بوحدات ارتفاع: الصفحة الأولى أضيق لأنها تحمل بيانات
 * الجلسة، وصفحات المتابعة أوسع. الاسم الطويل يستهلك أكثر من وحدة، فلا يُقصّ
 * أي اسم عند كثرة الورثة. الصفحات الإضافية تُدرج قبل صفحات الكتابة.
 */
const PARTY_UNITS_FIRST_PAGE = 12;
const PARTY_UNITS_PER_INFO_PAGE = 22;
/* قياس الصفحة الأولى: صف البيانات 22px + 17px لكل سطر، ورأس المحضر وبياناته
   في حدود 340px. ما زاد عليها يُخصم من جدول الأطراف بوحدة 34px. */
const INFO_ROW_BASE_PX = 22;
const INFO_ROW_LINE_PX = 17;
const FIRST_PAGE_HEADER_PX = 340;
const PARTY_UNIT_PX = 34;

function cellUnits(value) {
  return 1 + Math.max(0, Math.ceil(String(value ?? '').length / PARTY_UNIT_PX) - 1);
}

function partyRowUnits(row) {
  return Math.max(1, ...row.map(cellUnits));
}

function cleanPartySections(sections) {
  return (sections || [])
    .map((section) => ({
      title: String(section?.title || '').trim(),
      columns: (section?.columns || []).map((column) => String(column ?? '')),
      rows: (section?.rows || []).filter(
        (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim())
      ),
      emptyText: String(section?.emptyText || '').trim(),
      note: String(section?.note || '').trim(),
    }))
    .filter((section) => section.title || section.note);
}

function partyBlocksHtml(blocks) {
  return blocks
    .map((block) => {
      if (block.note) return `<p>${esc(block.note)}</p>`;
      const label = block.part > 1 ? `${block.title} (تابع ${arabicNumber(block.part)})` : block.title;
      if (!block.rows.length) {
        return `<h3>${esc(label)}</h3>${
          block.emptyText ? `<p class="muted">${esc(block.emptyText)}</p>` : ''
        }`;
      }
      return `<h3>${esc(label)}</h3><table><thead><tr>${block.columns
        .map((column) => `<th>${esc(column)}</th>`)
        .join('')}</tr></thead><tbody>${block.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    })
    .join('');
}

/**
 * ميزانية الصفحة الأولى: بيانات الجلسة تأكل ارتفاعها قبل جدول الأطراف.
 * 10 صفوف بيانات ملتفة تملأ الورقة وحدها، فلا يبقى للأطراف متّسع —
 * وإلا نزل الجدول تحت حد الورقة وقُصّ. تُعاد 0 عندئذ فتبدأ الأطراف بصفحة تالية.
 */
function firstPageUnits(infoRows) {
  const infoPx = (infoRows || []).reduce(
    (sum, row) =>
      sum + INFO_ROW_BASE_PX + INFO_ROW_LINE_PX * Math.max(cellUnits(row?.[0]), cellUnits(row?.[1])),
    0
  );
  const excess = Math.max(0, Math.ceil((infoPx - FIRST_PAGE_HEADER_PX) / PARTY_UNIT_PX));
  return Math.max(0, PARTY_UNITS_FIRST_PAGE - excess);
}

/**
 * تقسيم جداول الأطراف على صفحات: كل صفحة تحمل رأس الجدول مرة أخرى، ويُوسم
 * الجزء التالي «(تابع ٢)» ثم «(تابع ٣)»… فلا يتكرر وسم متطابق. تعيد قائمة
 * صفحات، كل صفحة قائمة كتل.
 */
function paginateParties(sections, firstUnits = PARTY_UNITS_FIRST_PAGE) {
  const clean = cleanPartySections(sections);
  if (!clean.length) return [];
  const pages = [];
  let page = { blocks: [], units: 0 };
  /* الصفحة الأولى تُدفع ولو فارغة: الكتابة تحملها، والأطراف تبدأ بعدها */
  let first = true;
  const flush = () => {
    if (page.blocks.length || first) pages.push(page);
    first = false;
    page = { blocks: [], units: 0 };
  };
  const budget = () => (first ? firstUnits : PARTY_UNITS_PER_INFO_PAGE);

  for (const section of clean) {
    if (!section.rows.length) {
      const need = 2 + cellUnits(section.title);
      if (page.units + need > budget()) flush();
      page.blocks.push({
        title: section.title,
        columns: section.columns,
        rows: [],
        emptyText: section.emptyText,
        part: 1,
      });
      page.units += need;
    } else {
      let index = 0;
      let part = 1;
      while (index < section.rows.length) {
        /* 3 وحدات تقديرية لعنوان الجدول ورأس الأعمدة */
        const capacity = budget() - page.units - 3;
        if (capacity < 1) {
          flush();
          continue;
        }
        const rows = [];
        let units = 0;
        while (index < section.rows.length) {
          const rowUnits = partyRowUnits(section.rows[index]);
          if (rows.length && units + rowUnits > capacity) break;
          rows.push(section.rows[index]);
          units += rowUnits;
          index += 1;
        }
        page.blocks.push({
          title: section.title,
          columns: section.columns,
          rows,
          part,
        });
        page.units += 3 + units;
        part += 1;
        if (index < section.rows.length) flush();
      }
    }
    if (section.note) {
      if (page.units + 1 > budget()) flush();
      page.blocks.push({ note: section.note });
      page.units += 1;
    }
  }
  flush();
  return pages;
}

/**
 * بناء صفحة المحضر كاملة.
 *
 * @param {object} opts
 * @param {object} opts.office      بيانات المكتب (readOffice أو estOffice)
 * @param {string} opts.kind        نوع المحضر («محضر جلسة تحكيم» / «محضر جلسة فرز»)
 * @param {string} opts.title       العنوان المطبوع
 * @param {string} opts.ref         رقم المحضر المتسلسل
 * @param {string} opts.dateText    تاريخ الجلسة
 * @param {Array}  opts.infoRows    صفوف [التسمية، القيمة] لبيانات الجلسة
 * @param {Array}  opts.partySections جداول الأطراف المهيكلة: [{ title, columns, rows, emptyText, note }]
 * @param {string} opts.partiesHtml جدول أطراف جاهز (توافق خلفي؛ لا يُقسَّم)
 * @param {Array}  opts.signatureGroups خانات التوقيع
 * @param {string} opts.note        ملاحظة أسفل آخر صفحة
 * @param {number} opts.pages       عدد صفحات الكتابة والتوقيع المطلوب (تضاف صفحات الأطراف عند الحاجة)
 */
/**
 * ترويسة القالب الرسمي: الجمهورية اليمنية — وزارة العدل — المحكمة، وسط الورقة.
 * لا تحمل شعارًا ولا بيانات مكتب، وتُطبع فوق اسم النموذج مباشرة.
 */
function officialHeaderHtml({ court = '', department = '' } = {}) {
  const courtName = String(court || '').trim();
  /* لا نكرر «محكمة» إن كتبها المستخدم في الاسم */
  const courtLine = /^محكم/.test(courtName) ? courtName : courtName ? `محكمة ${courtName}` : '';
  return `<header class="min-official-head" dir="rtl">
    <div class="min-official-state">الجمهورية اليمنية</div>
    <div class="min-official-ministry">وزارة العدل</div>
    ${courtLine ? `<div class="min-official-court">${esc(courtLine)}</div>` : ''}
    ${department ? `<div class="min-official-department">${esc(department)}</div>` : ''}
  </header>`;
}

export async function minutesPrintHtml({
  office: officeInput,
  official = false,
  judicial = null,
  kind = 'محضر جلسة',
  title = 'نموذج محضر جلسة',
  ref = '',
  dateText = '',
  infoRows = [],
  partySections = [],
  partiesHtml = '',
  signatureGroups = [],
  note = '',
  pages = 3,
  hideReference = false,
  hideSignatureNames = false,
  leadHtml = '',
  caseHtml = '',
  presented = false,
  decisionHtml = '',
}) {
  const office = normalizeOffice(officeInput);
  /* الورق المطبوع مسبقًا: لا تُطبع الترويسة، وتُترك المسافة العلوية بالملم فقط */
  const prePrinted = office.paperMode === 'preprinted';
  /* القالب الرسمي يطبع ترويسة العدل/المحكمة بدل ترويسة المكتب */
  const headerHtml = prePrinted
    ? ''
    : official
      ? officialHeaderHtml(judicial || {})
      : letterheadHeaderHtml(office);
  /*
   * المساحة العلوية المحجوزة في الوضع العادي = هامش الورقة 11ملم + ارتفاع الترويسة
   * (~47ملم). ما يزيد عليها في وضع الورق المطبوع مسبقًا يُخصم من ميزانيات
   * الأسطر وجداول الأطراف وخانات التوقيع، فلا يتسلل أي سطر إلى هامش التذييل.
   */
  const reservedTopMm = 58;
  const extraTopMm = prePrinted ? Math.max(0, office.paperMarginMm - reservedTopMm) : 0;
  const linePenalty = Math.ceil(extraTopMm / 6);
  const requestedPages = normalizeMinutePages(pages);
  const groups = cleanGroups(signatureGroups);
  const manifest = await signatureManifest(groups);
  const signatureRows = groups.reduce((sum, g) => sum + g.names.length, 0);
  const signatureUnits = groups.reduce(
    (sum, g) => sum + g.names.reduce((rowSum, name) => rowSum + nameUnits(name), 0),
    0
  );
  /* التوقيعات تبقى في آخر صفحة كتابة فقط إذا كانت صغيرة ومضمونة الارتفاع.
     وعند طلب صفحة واحدة لا يبقى متسع لخانات التوقيع بعد بيانات الجلسة
     والأطراف، فتُنقل إلى ورقة توقيع مستقلة بدل قصّها أسفل الورقة. */
  const inlineSignatures =
    requestedPages > 1 &&
    signatureRows <= INLINE_SIGNATURE_ROWS &&
    signatureUnits <= INLINE_SIGNATURE_UNITS;
  const signatureSheetList = inlineSignatures ? [] : signaturePages(groups);
  /* عدد الصفحات المطلوب يبقى للكتابة والتوقيع، وتُضاف صفحات الأطراف قبلهما عند الحاجة. */
  const writingPages = inlineSignatures
    ? requestedPages
    : Math.max(requestedPages, signatureSheetList.length + 1) - signatureSheetList.length;
  const partyPages = paginateParties(partySections, firstPageUnits(infoRows));
  const hasPartyPages = partyPages.length > 0;
  const infoSheets = Math.max(0, partyPages.length - 1);
  const totalPages = writingPages + infoSheets + signatureSheetList.length;
  const htmlPages = [];
  const metaParts = [];
  if (!hideReference) metaParts.push(`المرجع: <b dir="ltr">${esc(ref)}</b>`);
  if (dateText) metaParts.push(`التاريخ: ${esc(dateText)}`);
  /* صفحات المتابعة تحمل هوية النموذج نفسها: وسم «تابع» يسارًا ونوع المحضر يمينًا */
  const continuationTop = (heading = '') => `
      <div class="min-form-head">
        <span class="min-form-tag">(نموذج: تابع محضر جلسة)</span>
        <span class="min-form-kind">${esc(kind)}</span>
      </div>${heading ? `<div class="min-cont">${heading}</div>` : ''}`;

  /* بصمة كل صفحة: المرجع + رقمها + مجموع الصفحات، في رمز QR داخل الورقة */
  const sealFor = async (pageNumber) => {
    const svg = await minuteQrSvg(minuteQrPayload(ref, pageNumber, totalPages, manifest));
    return `<div class="min-qr" title="بصمة الصفحة ${pageNumber} من ${totalPages}">
      ${svg}<span dir="ltr">${hideReference ? `${pageNumber}/${totalPages}` : `${esc(ref)} · ${pageNumber}/${totalPages}`}</span>
    </div>`;
  };

  const renderWritingPage = async (index) => {
    const first = index === 0;
    const lastWriting = index === writingPages - 1;
    const pageNumber = first ? 1 : 1 + infoSheets + index;
    const showInlineSignatures = inlineSignatures && lastWriting;
    const firstPartyRows = hasPartyPages
      ? partyPages[0].blocks.reduce((sum, block) => sum + (block.rows?.length || 0), 0)
      : 0;
    const baseLines = showInlineSignatures
      ? 6
      : first && hasPartyPages
        ? Math.max(2, linesFor(0, writingPages) - Math.ceil(firstPartyRows / 2))
        : linesFor(index, writingPages);
    /* خصم أسطر الهامش العلوي الإضافي حتى لا يُقتطع آخر سطر عند الورق الجاهز،
       مع إبقاء سطرين على الأقل كي لا يتمدد سطر واحد على كامل الفراغ.
       صفحة التوقيعات المضمّنة تحتفظ بأسطرها الستة لأن خانات التوقيع تحجز
       ارتفاعها بنفسها، فتقسيم الأسطر الستة يمنع تمدد سطرين إلى 40 ملم. */
    const lines = showInlineSignatures ? baseLines : Math.max(2, baseLines - linePenalty);
    const seal = await sealFor(pageNumber);
    const partiesContent = first
      ? hasPartyPages
        ? partyBlocksHtml(partyPages[0].blocks)
        : partiesHtml
      : '';
    htmlPages.push(`<div class="sheet minute-sheet${first ? ' min-first' : ''}${lastWriting ? ' min-last' : ''}">
      ${headerHtml}
      ${
        first
          ? `<div class="min-form-head">
               <span class="min-form-kind">${esc(kind)}</span>
               <span class="min-form-tag">(نموذج: محضر جلسة)</span>
             </div>
             <h1 class="min-form-title">${esc(title)}</h1>
             <div class="min-form-meta">${metaParts.join(' · ')}</div>
             ${leadHtml ? `<div class="min-lead">${leadHtml}</div>` : ''}
             ${presented ? `<div class="min-petition">قدمت</div>` : ''}
             ${caseHtml ? `<div class="min-lead">${caseHtml}</div>` : ''}
             ${infoTable(infoRows)}
             ${partiesContent ? `<div class="min-parties">${partiesContent}</div>` : ''}
             ${decisionHtml ? `<div class="min-decision"><h3>القرار</h3>${decisionHtml}</div>` : ''}`
          : continuationTop()
      }
      ${ruled(lines)}
      ${showInlineSignatures ? `${signatureForm(groups, hideSignatureNames)}${note ? `<div class="min-note">${esc(note)}</div>` : ''}` : ''}
      ${seal}
      ${letterheadFooterHtml(office, { pageField: true })}
    </div>`);
  };

  const renderPartyPage = async (pageIndex) => {
    const pageNumber = 1 + pageIndex;
    const seal = await sealFor(pageNumber);
    htmlPages.push(`<div class="sheet minute-sheet min-info-sheet">
      ${headerHtml}
      ${continuationTop(`بيانات الأطراف — تابع ${arabicNumber(pageIndex + 1)}`)}
      <div class="min-parties">${partyBlocksHtml(partyPages[pageIndex].blocks)}</div>
      ${seal}
      ${letterheadFooterHtml(office, { pageField: true })}
    </div>`);
  };

  await renderWritingPage(0);
  for (let pageIndex = 1; pageIndex < partyPages.length; pageIndex += 1) {
    await renderPartyPage(pageIndex);
  }
  for (let index = 1; index < writingPages; index += 1) {
    await renderWritingPage(index);
  }

  for (let index = 0; index < signatureSheetList.length; index += 1) {
    const sheet = signatureSheetList[index];
    const pageNumber = writingPages + infoSheets + index + 1;
    const lastSignatureSheet = index === signatureSheetList.length - 1;
    const seal = await sealFor(pageNumber);
    htmlPages.push(`<div class="sheet minute-sheet min-signature-sheet">
      ${headerHtml}
      ${continuationTop(index === 0 ? 'خانات التوقيع' : `خانات التوقيع (تابع ${arabicNumber(index + 1)})`)}
      ${signatureColumnsHtml(sheet.columns, hideSignatureNames)}
      ${lastSignatureSheet && note ? `<div class="min-note">${esc(note)}</div>` : ''}
      ${seal}
      ${letterheadFooterHtml(office, { pageField: true })}
    </div>`);
  }

  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(office.name)}</title>
<style>/* خط عربي مضمّن مع الصفحة: جهاز بلا خط عربي كان يطبع العربية مربّعات */
@font-face { font-family: 'Amiri'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/Amiri-Regular.ttf') format('truetype'); }
${letterheadCss({
    template: office.template,
    font: office.font,
    page: 'A4 portrait',
    prePrinted,
    topMm: office.paperMarginMm,
  })}
  .minute-sheet { height: 297mm; min-height: 297mm; padding-bottom: 20mm; overflow: hidden; page-break-after: always; break-after: page; }
  .minute-sheet:last-of-type { page-break-after: auto; break-after: auto; }
  .min-cont { margin-top: 3mm; font-size: 10pt; font-weight: 700; color: var(--lh-gold); text-align: center; letter-spacing: .4px; }
  /* صدر المحضر كنموذج المحكمة: جمل الجلسة والرئاسة على سطور منقّطة، ثم «قدمت» وسطًا */
  .min-lead { margin-top: 2.6mm; font-size: 10.4pt; line-height: 1.9; }
  .min-lead > div { padding: 1mm 0; border-bottom: .5pt dotted #9aa8c2; }
  .min-lead b { color: var(--lh-ink); font-weight: 700; }
  .min-lead .min-against { text-align: center; font-size: 14pt; font-weight: 700; }
  .min-petition { margin: 2.6mm 0 1.4mm; text-align: center; font-size: 13pt; font-weight: 700; color: var(--lh-ink); }
  /* هوية المحضر الرسمية: نموذج المحكمة — تسمية النموذج يسارًا، نوع المحضر يمينًا،
     ثم «محضر جلسة» وسطًا بخط مزدوج، ثم بيانات الجلسة على سطور منقّطة. */
  /* ترويسة القالب الرسمي: ثلاث كلمات متدرجة وسط الورقة، بلا شعار أو بيانات مكتب */
  .min-official-head { text-align: center; padding-top: 1mm; }
  .min-official-state { font-size: 13pt; font-weight: 700; color: var(--lh-ink); letter-spacing: .4px; }
  .min-official-ministry { font-size: 11.4pt; font-weight: 700; color: var(--lh-ink2); margin-top: .8mm; }
  .min-official-court { font-size: 12.4pt; font-weight: 700; color: var(--lh-ink); margin-top: 1.4mm; padding-bottom: 1.6mm; border-bottom: 1.2pt double var(--lh-gold); }
  .min-official-department { font-size: 9.4pt; color: #5b6577; margin-top: 1mm; }
  .min-form-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 8px; margin-top: 1mm; font-size: 8.4pt; color: #5b6577; }
  .min-form-tag { letter-spacing: .2px; }
  .min-form-kind { font-weight: 700; color: var(--lh-gold); }
  .min-form-title { margin: 2.4mm 0 0; padding-bottom: 2.8mm; text-align: center; font-size: 21pt; font-weight: 700; letter-spacing: .6px; color: var(--lh-ink); position: relative; line-height: 1.25; }
  .min-form-title::after { content: ''; position: absolute; bottom: 0; left: 50%; transform: translateX(-50%); width: 62mm; border-bottom: 2.4pt double var(--lh-gold); }
  .min-form-meta { margin-top: 3mm; text-align: center; font-size: 8.8pt; color: #5b6577; }
  .min-form-meta b { color: var(--lh-ink2); }
  .min-kv { margin-top: 3.4mm; border-collapse: collapse; }
  .min-kv th, .min-kv td { border: 0; border-bottom: .5pt dotted #9aa8c2; padding: 1.6mm 2.4mm; text-align: right; font-size: 10.4pt; }
  .min-kv th { background: transparent; color: var(--lh-ink); width: 28%; font-weight: 700; }
  .min-kv td { font-weight: 500; }
  .min-kv tr:last-child th, .min-kv tr:last-child td { border-bottom: .6pt solid #b9c2d1; }
  .min-parties { margin-top: 3mm; }
  .min-parties h3 { font-size: 11pt; color: var(--lh-ink); margin: 0 0 1.4mm; padding-bottom: 1mm; border-bottom: .6pt solid #e3e8f2; }
  .min-parties table { width: 100%; border-collapse: collapse; font-size: 9.6pt; }
  .min-parties th, .min-parties td { border: .5pt solid #dbe2ef; padding: 1.2mm 2mm; text-align: right; }
  .min-parties th { background: #f7f9fe; font-weight: 600; }
  .min-parties p { margin: 0 0 1.2mm; font-size: 10pt; line-height: 1.7; }
  /* القرار في القالب الرسمي: نص الجلسة كما حُرر، وإن لم يُسجَّل تبقى الأسطر للكتابة */
  .min-decision { margin-top: 3mm; }
  .min-decision h3 { font-size: 11pt; color: var(--lh-ink); margin: 0 0 1.4mm; padding-bottom: 1mm; border-bottom: .6pt solid #e3e8f2; }
  .min-decision p { margin: 0 0 1.4mm; font-size: 10pt; line-height: 1.8; text-align: justify; }
  .minute-sheet .ruled { flex: 1 1 auto; display: flex; flex-direction: column; justify-content: space-between; margin-top: 4mm; }
  /* الحد الأدنى 5.8 ملم لا 6: أسطر الصفحة الأولى تملأ الفراغ المتبقي،
     و6 ملم كانت تمنع الانكماش فتمدد الورقة بكسلات قليلة مع الخط العربي. */
  .minute-sheet .ruled .line { flex: 1 1 0; min-height: 5.8mm; border-bottom: .5pt dotted #9aa8c2; }
  /* خانات التوقيع في آخر صفحة كتابة: ثلاثة أعمدة بلا إطار كما في النموذج */
  .min-sign-form { margin-top: 4.5mm; display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm 6mm; align-items: start; }
  .min-sign-form .sig-label { font-size: 9.4pt; font-weight: 700; color: var(--lh-ink); }
  .min-sign-form .sig-row { padding: 1mm 0 1.6mm; }
  .min-sign-form .sig-name { min-height: 3.6mm; font-size: 8.8pt; }
  .min-sign-form .sig-space { height: 8mm; }
  .sig-group { border: .5pt solid #dbe2ef; border-radius: 2mm; padding: 2mm 3mm 3mm; page-break-inside: avoid; break-inside: avoid; }
  .sig-label { font-size: 9.6pt; font-weight: 700; color: var(--lh-ink); margin-bottom: 1.4mm; }
  .sig-row { display: flex; flex-direction: column; gap: 1mm; padding: 1mm 0 2mm; }
  .sig-name { font-size: 9.2pt; color: #35435f; overflow-wrap: anywhere; }
  .sig-space { display: block; border-bottom: .5pt dashed #a9b6cf; height: 10mm; }
  /* صفحة التوقيعات: عمودان صريحان، كل مجموعة كاملة داخل عمودها، وتُعبّأ الصفحة قبل التالية */
  .min-signature-sheet .min-sign { flex: 1 1 auto; display: flex; align-items: flex-start; gap: 6mm; margin-top: 4mm; }
  .min-signature-sheet .sig-col { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 2mm; }
  .min-signature-sheet .sig-group { width: 100%; padding: 1.4mm 2.4mm 2mm; }
  .min-signature-sheet .sig-space { height: 9mm; }
  /* مساحة أسفل الملاحظة تفصلها عن قاعدة التذييل المطلقة، فلا يمر السطر تحتها.
     8 ملم تكفي لأطول خط عربي: خط التذييل يرتفع مع ارتفاع حروفه فوق حد 6 ملم. */
  .min-note { margin-top: 3mm; margin-bottom: 8mm; font-size: 8.6pt; color: #5b6577; text-align: center; }
  .min-qr { position: absolute; right: 9mm; bottom: 5mm; width: 16mm; display: flex; flex-direction: column; align-items: center; gap: .4mm; background: #fff; padding: .5mm; z-index: 2; }
  .minute-sheet .lh-foot-lines { padding-right: 18mm; }
  /* ترقيم النموذج الورقي: «رقم الصفحة ( ...... )» وسط التذييل، لا «الصفحة ن من م» */
  .minute-sheet .lh-page { position: static; text-align: center; margin-top: 1.2mm; }
  .min-qr svg { width: 14mm; height: 14mm; display: block; }
  .min-qr span { font-size: 4.6pt; color: #5b6577; white-space: nowrap; max-width: 17mm; overflow: hidden; }
  .actions { position: fixed; inset-inline-start: 16px; bottom: 16px; display: flex; gap: 10px; align-items: center; background: #fff; padding: 8px 12px; border-radius: 10px; box-shadow: 0 8px 24px rgba(13,31,66,.18); }
  .actions button { font-family: inherit; background: #0d1f42; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; cursor: pointer; }
  .actions .hint { font-size: 11px; color: #5b6577; max-width: 280px; }
  @media print {
    body { background: #fff; }
    .minute-sheet { margin: 0; box-shadow: none; }
    .actions { display: none; }
    @page { size: A4 portrait; margin: 0; }
  }
</style></head>
<body>
  ${htmlPages.join('\n')}
  <div class="actions">
    <button onclick="window.print()">طباعة المحضر</button>
    <div class="hint">اختر عدد صفحات المحضر من الشاشة قبل الطباعة. كل صفحة تحمل ترويسة المكتب وتذييله.</div>
  </div>
  <script>
    /* الطباعة الفورية لصفحة مستقلة فقط. داخل معاينة النظام (إطار) لا نطبع
       تلقائيًا؛ للمعاينة زر طباعة خاص بها فلا تظهر نافذة طابعة مزدوجة. */
    if (window.top === window) {
      window.addEventListener('load', function () {
        setTimeout(function () {
          try { window.print(); } catch (e) { /* بعض المتصفحات تمنع الطباعة التلقائية */ }
        }, 400);
      });
    } else {
      var actions = document.querySelector('.actions');
      if (actions) actions.remove();
    }
  </script>
</body></html>`;
}
