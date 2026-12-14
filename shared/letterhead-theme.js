/**
 * مولّد الأكليشة (ترويسة + تذييل + إطار) — مصدر واحد للخادم والواجهة والطباعة.
 *
 * كل القيم تُشتق من بيانات المكتب المحفوظة في الإعدادات، ولا يوجد أي اسم أو
 * رقم مكتب ثابت في الكود. يُستخدم في معاينة المحرر الحية وفي صفحات الطباعة
 * وفي تصدير Word، فما يراه المحامي على الشاشة هو ما يُطبع حرفيًا.
 */

export const LETTERHEAD_TEMPLATES = [
  { id: 'royal', name: 'ملكي ذهبي وكحلي', hint: 'كحلي فاخر بزخرفة ذهبية — الافتراضي' },
  { id: 'classic', name: 'كلاسيكي رسمي', hint: 'خطوط سوداء هادئة وإطار رسمي' },
  { id: 'modern', name: 'حديث بسيط', hint: 'مساحات بيضاء وشريط رفيع' },
];

export const LETTERHEAD_FONTS = [
  { id: 'Traditional Arabic', name: 'Traditional Arabic' },
  { id: 'Amiri', name: 'Amiri' },
  { id: 'Cairo', name: 'Cairo' },
  { id: 'Sakkal Majalla', name: 'Sakkal Majalla' },
  { id: 'Arial', name: 'Arial' },
];

export const TEMPLATE_IDS = LETTERHEAD_TEMPLATES.map((t) => t.id);

import { normalizeProfession, professionTitle } from './professions.js';

const PALETTES = {
  royal: { ink: '#0d1f42', ink2: '#1c3f7d', gold: '#c1a24e', soft: '#fbf7ec', rule: '#c1a24e' },
  classic: { ink: '#1b1b1b', ink2: '#3c3c3c', gold: '#8a6d2f', soft: '#f7f6f2', rule: '#1b1b1b' },
  modern: { ink: '#16324f', ink2: '#3d5a80', gold: '#b98a3c', soft: '#f4f7fb', rule: '#dbe4ef' },
};

export function paletteOf(template) {
  return PALETTES[TEMPLATE_IDS.includes(template) ? template : 'royal'];
}

/**
 * شعار العدالة الافتراضي: قرص أسود وأحمر، سيف أبيض قائم، وكفّتا ميزان.
 * SVG داخلي بلا صورة خارجية، فيظهر نفسه في المعاينة والطباعة وتصدير Word.
 * يظهر لكل مكتب لم يرفع شعارًا خاصًا به، ويُستبدل من الإعدادات.
 */
export function justiceEmblemSvg({ size = 62 } = {}) {
  return `<svg class="lh-emblem" viewBox="0 0 120 120" width="${size}" height="${size}" role="img" aria-label="شعار العدالة — الميزان والسيف" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <clipPath id="lhEmblemClip"><circle cx="60" cy="60" r="56"/></clipPath>
    <linearGradient id="lhSteel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d6dae0"/>
    </linearGradient>
  </defs>
  <g clip-path="url(#lhEmblemClip)">
    <rect x="0" y="0" width="60" height="120" fill="#121212"/>
    <rect x="60" y="0" width="60" height="120" fill="#c4161c"/>
  </g>
  <circle cx="60" cy="60" r="56" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="1.6"/>
  <g fill="url(#lhSteel)" stroke="#aeb4bd" stroke-width=".6">
    <rect x="18" y="39.4" width="84" height="4.8" rx="2.4"/>
    <circle cx="18" cy="41.8" r="4.2"/>
    <circle cx="102" cy="41.8" r="4.2"/>
    <path d="M6 62 Q18 78 30 62 Z"/>
    <path d="M90 62 Q102 78 114 62 Z"/>
  </g>
  <g stroke="url(#lhSteel)" stroke-width="2.6" fill="none" stroke-linecap="round">
    <path d="M18 44 L8 62 M18 44 L28 62"/>
    <path d="M102 44 L92 62 M102 44 L112 62"/>
  </g>
  <g fill="url(#lhSteel)" stroke="#aeb4bd" stroke-width=".6">
    <circle cx="60" cy="17.5" r="4.4"/>
    <rect x="56.4" y="21" width="7.2" height="12" rx="2"/>
    <rect x="45" y="32.4" width="30" height="5.2" rx="2.6"/>
    <path d="M60 38 L64.6 45 L64.6 76 L60 90 L55.4 76 L55.4 45 Z"/>
  </g>
  <path d="M60 42 L61.8 47 L61.8 74 L60 83 Z" fill="#ffffff" opacity=".7"/>
</svg>`;
}

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const ltr = (v) => `<span dir="ltr" style="unicode-bidi:isolate">${esc(v)}</span>`;

/** اختيار الشعار في وسط الترويسة: شعار العدالة الافتراضي أو شعار المكتب أو الاثنان */
export const normalizeMark = (value) => (value === 'logo' || value === 'both' ? value : 'scales');

/** يوحّد بيانات المكتب القادمة من الإعدادات (أو من الواجهة) */
export function normalizeOffice(office = {}) {
  const template = TEMPLATE_IDS.includes(office.template) ? office.template : 'royal';
  return {
    name: String(office.name || office.office_name || '').trim(),
    nameEn: String(office.nameEn || office.name_en || '').trim(),
    specialties: String(office.specialties || office.department || '').trim(),
    manager: String(office.manager || office.manager_name || '').trim(),
    managerTitle: String(office.managerTitle || office.manager_title || '').trim(),
    license: String(office.license || office.license_no || '').trim(),
    address: String(office.address || '').trim(),
    phone: String(office.phone || '').trim(),
    mobile: String(office.mobile || office.mobile_phone || '').trim(),
    whatsapp: String(office.whatsapp || '').trim(),
    email: String(office.email || '').trim(),
    website: String(office.website || '').trim(),
    footer: String(office.footer || office.letterhead || '').trim(),
    profession: normalizeProfession(office.profession),
    notaryRegister: String(office.notaryRegister || office.notary_register || '').trim(),
    notaryArea: String(office.notaryArea || office.notary_area || '').trim(),
    logoSrc: String(office.logo || office.logoSrc || '').trim(),
    mark: normalizeMark(office.mark),
    /* ورق مروس مطبوع مسبقًا: تُخفى الترويسة وتُترك مسافة علوية بالملليمتر */
    paperMode:
      office.paperMode === 'preprinted' || office.paper_mode === 'preprinted' ? 'preprinted' : 'letterhead',
    paperMarginMm: Math.min(
      80,
      Math.max(0, Number(office.paperMarginMm ?? office.paper_margin_mm ?? 40) || 0)
    ),
    template,
  };
}

/** تاريخ المستند بالصيغة العربية (سنة/شهر/يوم) — يُستخدم في عمود المرجع */
export function documentDate(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

export function templateFont(template, font) {
  const chosen = String(font || '').trim();
  /* أسماء الخطوط بعلامات مفردة: الناتج يُستخدم داخل سمة style="..." أيضًا،
     فالمزدوجة تقطع السمة ويُفقد خط الترويسة. */
  const stacks = {
    royal: `'${chosen || 'Amiri'}', 'Traditional Arabic', 'Sakkal Majalla', 'Cairo', 'Segoe UI', Tahoma, serif`,
    classic: `'${chosen || 'Traditional Arabic'}', 'Amiri', 'Times New Roman', 'Sakkal Majalla', serif`,
    modern: `'${chosen || 'Cairo'}', 'Segoe UI', Tahoma, 'Amiri', sans-serif`,
  };
  return stacks[template] || stacks.royal;
}

/**
 * نموذج الترويسة الوحيد: كل الحقول والقيم النهائية التي يراها المستخدم،
 * يستخدمه مولّد HTML (المطبوع/التصدير) ومكوّن React (المعاينة) معًا،
 * فلا يختلف عمود عن آخر بين الشاشة والورق.
 */
export function letterheadHeaderModel(officeInput, { reference = '', date = '', font = '' } = {}) {
  const o = normalizeOffice(officeInput);
  const showLogo = Boolean(o.logoSrc) && o.mark !== 'scales';
  /* المنتصف لا يبقى فارغًا: «شعار المكتب فقط» بلا شعار مرفوع يعود للشعار الافتراضي */
  const showEmblem = o.mark !== 'logo' || !o.logoSrc;
  const lawyer =
    o.profession === 'lawyer'
      ? [o.manager, o.managerTitle].filter(Boolean).join(' — ')
      : professionTitle(o.profession, {
          manager: o.manager,
          name: o.name,
          register: o.notaryRegister,
          area: o.notaryArea,
        });
  /* سطر الأمين الشرعي يجمع الاسم ورقم القيد والمنطقة معًا؛ لا نكرّرها أدناه. */
  const registration =
    o.profession !== 'notary'
      ? [
          o.notaryRegister ? `رقم القيد/الترخيص: ${o.notaryRegister}` : '',
          o.notaryArea ? `المنطقة/العزلة: ${o.notaryArea}` : '',
        ]
          .filter(Boolean)
          .join(' — ')
      : '';
  /* سطر بعنوان فقط (اسم/صفة) أو بعنوان وقيمة؛ تُهمل القيمة الفارغة تمامًا */
  const line = (className, text, value) => {
    const label = text ? String(text) : '';
    const hasValue = value !== undefined;
    const val = hasValue ? String(value ?? '') : '';
    if (hasValue && !val) return null;
    if (!label && !val) return null;
    return { className, text: label, value: val };
  };
  const rightLines = [
    line('lh-lawyer', lawyer),
    line('lh-lawyer', registration),
    line('lh-spec', o.specialties),
    line('lh-addr', o.address),
    line('lh-lic', 'ترخيص:', o.license),
  ].filter(Boolean);
  const leftLines = [
    line('lh-en', '', o.nameEn),
    line('lh-contact', 'هاتف:', o.phone),
    line('lh-contact', 'جوال:', o.mobile),
    line('lh-contact lh-email', '', o.email),
    line('lh-ref', 'المرجع:', reference),
    line('lh-ref', 'التاريخ:', date),
  ].filter(Boolean);
  return {
    printed: o.paperMode === 'preprinted',
    template: o.template,
    fontFamily: templateFont(o.template, font),
    name: o.name,
    rightLines,
    leftLines,
    showLogo,
    logoSrc: o.logoSrc,
    showEmblem,
    emblemSvg: showEmblem ? justiceEmblemSvg() : '',
    office: o,
  };
}

/** يبني سطرًا نصيًا من نموذج الترويسة نفسه الذي تستخدمه المعاينة */
export function letterheadLineHtml(line) {
  return `<div class="${esc(line.className)}">${
    line.text ? `${esc(line.text)} ` : ''
  }${line.value ? ltr(line.value) : ''}</div>`;
}

/**
 * رأس الترويسة الرسمي (ثلاثة أعمدة متوازنة من اليمين):
 * - يمين: اسم المكتب والمحامي والصفة والترخيص والعنوان.
 * - وسط: البسملة أعلى الميزان الرسمي أو شعار المكتب.
 * - يسار: بيانات التواصل والمرجع وتاريخ المستند.
 */
export function letterheadHeaderHtml(officeInput, { font, reference = '', date = '' } = {}) {
  const model = letterheadHeaderModel(officeInput, { font, reference, date });
  /* على ورق المكتب المطبوع مسبقًا لا تُطبع أي ترويسة — تبقى المسافة العلوية فقط */
  if (model.printed) return '';
  return `<header class="lh lh-${model.template}" style="font-family:${model.fontFamily}">
    <div class="lh-basmala">بسم الله الرحمن الرحيم</div>
    <div class="lh-grid">
      <div class="lh-side lh-right">
        <div class="lh-ar">${esc(model.name)}</div>
        ${model.rightLines.map(letterheadLineHtml).join('')}
      </div>
      <div class="lh-center">
        ${model.showLogo ? `<img class="lh-logo" src="${esc(model.logoSrc)}" alt="شعار المكتب">` : ''}
        ${model.emblemSvg}
      </div>
      <div class="lh-side lh-left">${model.leftLines.map(letterheadLineHtml).join('')}</div>
    </div>
  </header>
  <div class="lh-rule"><span></span></div>`;
}

const digits = (v) => String(v ?? '').replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

/**
 * تذييل ثابت: بيانات المكتب سطرين + ترقيم الصفحات.
 * `pageField` يطبع خانة فراغ للنموذج الورقي: «رقم الصفحة ( ...... )» بدل «الصفحة ن من م».
 */
export function letterheadFooterHtml(
  officeInput,
  { pageLabel = true, page = 1, total = 1, pageField = false } = {}
) {
  const o = normalizeOffice(officeInput);
  /* الأرقام والبريد والروابط بعزل ثنائي الاتجاه حتى لا تنقلب في السياق العربي */
  const line1 = [
    o.address,
    o.phone ? `هاتف: ${ltr(o.phone)}` : '',
    o.mobile ? `جوال: ${ltr(o.mobile)}` : '',
    o.whatsapp ? `واتساب: ${ltr(o.whatsapp)}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  const line2 = [
    o.email ? `البريد الإلكتروني: ${ltr(o.email)}` : '',
    o.website ? `الموقع الإلكتروني: ${ltr(o.website.replace(/^https?:\/\//, ''))}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  return `<footer class="lh-foot">
    <div class="lh-foot-rule"></div>
    <div class="lh-foot-lines">
      ${line1 ? `<div>${line1}</div>` : ''}
      ${line2 ? `<div>${line2}</div>` : ''}
      ${!line1 && !line2 && o.footer ? `<div>${esc(o.footer)}</div>` : ''}
    </div>
    ${
      pageLabel
        ? pageField
          ? '<div class="lh-page">رقم الصفحة ( ...... )</div>'
          : `<div class="lh-page">الصفحة <span class="pn">${digits(page)}</span> من <span class="pt">${digits(total)}</span></div>`
        : ''
    }
  </footer>`;
}

/**
 * أنماط الورقة (إطار + ترويسة + متن + تذييل) — مصدر واحد للمطبوع ولمعاينة المحرر.
 *
 * `scope` يقيّد كل القواعد داخل عنصر المعاينة (مثل ".rte-sheet") بدل الصفحة
 * كاملة، فتُحذف النسخة المكررة من src/styles.css ويبقى الشكل واحدًا.
 */
export function letterheadSheetCss({ template = 'royal', font = '', scope = '' } = {}) {
  const id = TEMPLATE_IDS.includes(template) ? template : 'royal';
  const p = PALETTES[id];
  const sel = (selector) => (scope ? `${scope} ${selector}` : selector);
  /* لكل عنصر في القائمة زائفه الخاص، وإلا صار الحدّ على الورقة نفسها لا على إطارها */
  const frameSel = (pseudo) =>
    scope ? `${scope}${pseudo}` : `.doc-sheet${pseudo}, .sheet${pseudo}`;
  const specColor = id === 'royal' ? '#7d6631' : '#5b6577';
  const hairline = id === 'royal' ? 'var(--lh-gold)' : '#b9c2d1';
  const ruleBefore =
    id === 'modern'
      ? 'var(--lh-rule)'
      : 'linear-gradient(90deg,var(--lh-gold),var(--lh-ink2) 45%,var(--lh-gold))';
  const footRule = id === 'royal' ? 'linear-gradient(90deg,var(--lh-gold),var(--lh-ink2))' : 'var(--lh-rule)';
  const border =
    id === 'classic'
      ? '1.4pt double #1b1b1b'
      : id === 'modern'
        ? '1pt solid var(--lh-rule)'
        : '1.4pt double var(--lh-gold)';
  return `
  ${scope || ':root'} { --lh-ink:${p.ink}; --lh-ink2:${p.ink2}; --lh-gold:${p.gold}; --lh-soft:${p.soft}; --lh-rule:${p.rule}; }
  ${frameSel('::before')} { content:''; position:absolute; inset:5mm; pointer-events:none; border:${border}; }
  ${
    id === 'royal'
      ? `${frameSel('::after')} { content:''; position:absolute; inset:7mm; pointer-events:none; border:.4pt solid rgba(193,162,78,.35); }`
      : ''
  }
  ${sel('.lh')} { padding:0 2mm 2mm; border-bottom:1.1pt double ${hairline}; }
  ${sel('.lh-grid')} { display:grid; grid-template-columns:1fr auto 1fr; align-items:center; gap:8mm; }
  ${sel('.lh-basmala')} { text-align:center; font-size:12pt; font-weight:700; color:var(--lh-ink); letter-spacing:.3px; margin:0 0 2.4mm; }
  ${sel('.lh-side')} { display:flex; flex-direction:column; gap:1mm; }
  ${sel('.lh-right')} { text-align:right; }
  ${sel('.lh-left')} { text-align:left; }
  ${sel('.lh-ar')} { font-size:17pt; font-weight:700; line-height:1.3; color:var(--lh-ink); letter-spacing:.2px; }
  ${sel('.lh-lawyer')} { font-size:10pt; font-weight:700; color:var(--lh-ink2); line-height:1.5; }
  ${sel('.lh-spec')} { font-size:8.6pt; color:${specColor}; font-weight:600; }
  ${sel('.lh-en')} { font-size:10pt; font-weight:700; color:var(--lh-ink2); letter-spacing:.6px; text-transform:uppercase; }
  ${sel('.lh-lic')} { font-size:7.8pt; color:#6b7383; line-height:1.55; }
  ${sel('.lh-addr')} { font-size:8.2pt; color:#5b6577; line-height:1.5; }
  ${sel('.lh-contact')} { font-size:8.2pt; color:#5b6577; line-height:1.6; }
  ${sel('.lh-ref')} { font-size:8.2pt; color:var(--lh-ink2); font-weight:600; line-height:1.6; }
  ${sel('.lh-center')} { display:flex; align-items:center; gap:3mm; }
  ${sel('.lh-logo')} { max-width:20mm; max-height:20mm; object-fit:contain; }
  ${sel('.lh-emblem')} { display:block; }
  ${sel('.lh-rule')} { margin:3.4mm 0 3mm; display:flex; flex-direction:column; gap:.9mm; }
  ${sel('.lh-rule')}::before, ${sel('.lh-rule')}::after { content:''; display:block; }
  ${sel('.lh-rule')}::before { height:1.6pt; background:${ruleBefore}; }
  ${sel('.lh-rule')}::after { height:.5pt; background:${hairline}; }
  ${sel('.doc-body, .body')} { flex:1; font-size:13pt; line-height:1.95; text-align:justify; text-justify:inter-word; overflow-wrap:break-word; }
  ${sel('.doc-body p, .body p')} { margin:0 0 2.6mm; }
  ${sel('.doc-body h1')} { font-size:16pt; text-align:center; margin:0 0 3mm; }
  ${sel('.doc-body h2')} { font-size:14pt; margin:3mm 0 2mm; }
  ${sel('.doc-body h3')} { font-size:12.5pt; margin:2.6mm 0 1.6mm; }
  ${sel('.doc-body ul, .doc-body ol')} { margin:0 0 2.6mm; padding-inline-start:7mm; }
  ${sel('.doc-body li')} { margin-bottom:1.4mm; }
  ${sel('.doc-body table')} { width:100%; border-collapse:collapse; margin:0 0 3mm; font-size:11pt; }
  ${sel('.doc-body th, .doc-body td')} { border:.6pt solid #9aa6b8; padding:1.6mm 2mm; vertical-align:top; }
  ${sel('.doc-body th')} { background:var(--lh-soft); font-weight:700; }
  ${sel('.doc-body .basmala')} { text-align:center; font-weight:700; font-size:14pt; margin:0 0 4mm; }
  ${sel('.doc-body .court-line')} { text-align:center; font-weight:700; text-decoration:underline; font-size:13.5pt; margin:0 0 3mm; }
  ${sel('.doc-body .subject-line')} { font-weight:700; text-decoration:underline; margin:0 0 2.5mm; }
  ${sel('.doc-body .parties')} { font-weight:700; margin:0 0 1.6mm; }
  ${sel('.doc-body .greeting')} { margin:0 0 2.5mm; }
  ${sel('.doc-body .section-head')} { background:#FDF3EB; font-weight:700; text-decoration:underline; padding:1.4mm 2.4mm; margin:3.4mm 0 2mm; border-inline-start:1mm solid var(--lh-gold); }
  ${sel('.doc-body .sign-off')} { margin-top:8mm; }
  ${sel('.doc-body blockquote')} { margin:0 0 2.6mm; padding:1.6mm 4mm; border-inline-start:1mm solid var(--lh-gold); background:#fcfaf4; font-weight:600; }
  ${sel('.lh-foot')} { position:${scope ? 'static' : 'absolute'}; left:14mm; right:14mm; bottom:9mm;${
    scope ? ' margin-top:6mm; padding-top:2mm;' : ''
  } font-family:${templateFont(id, font)}; }
  ${sel('.lh-foot-rule')} { height:1.2pt; background:${footRule}; margin-bottom:1.6mm; }
  ${sel('.lh-foot-lines')} { text-align:center; font-size:7.8pt; color:#5b6577; line-height:1.7; }
  ${sel('.lh-page')} { ${
    scope ? 'display:none;' : 'position:absolute; left:0; bottom:-1mm;'
  } font-size:7.8pt; color:#6b7383; }
  `;
}

/**
 * الخط العربي المضمّن: يُحمّل مع كل صفحة طباعة من الموقع نفسه.
 * الجهاز الذي لا يملك خطًا عربيًا كان يطبع العربية مربّعات.
 */
export const PRINT_FONT_FACE_CSS = `@font-face { font-family: 'Amiri'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/Amiri-Regular.ttf') format('truetype'); }`;

/** أنماط ورقة A4 الكاملة للمطبوع (صفحة + إطار + ترويسة/تذييل + أوامر الطباعة) */
export function letterheadCss({ template = 'royal', font = '', page = 'A4 portrait', prePrinted = false, topMm = 40 } = {}) {
  const id = TEMPLATE_IDS.includes(template) ? template : 'royal';
  const safeTop = Math.min(80, Math.max(0, Number(topMm) || 0));
  const sheetPaddingTop = prePrinted ? `${safeTop}mm` : '11mm';
  const bodyHeight = prePrinted ? `${Math.max(150, 271 - safeTop)}mm` : '222mm';
  return `
  /* الخط نفسه لكل صفحات الطباعة: الترويسة والكشف وتقرير الحصر والمحضر */
  ${PRINT_FONT_FACE_CSS}
  * { box-sizing: border-box; }
  html, body { margin:0; padding:0; }
  body { background:#e9edf4; color:var(--lh-ink); font-family:${templateFont(id, font)}; }
  .doc-sheet, .sheet {
    position: relative; background:#fff; width:210mm; min-height:297mm; margin:16px auto;
    padding:${sheetPaddingTop} 14mm 10mm; box-shadow:0 10px 40px rgba(13,31,66,.18);
    display:flex; flex-direction:column;
  }
  .sheet { padding-bottom:24mm; }
  .doc-sheet { height:297mm; overflow:hidden; }
  .doc-sheet .doc-body { flex:0 0 auto; height:${bodyHeight}; min-height:0; overflow:hidden; }
  .doc-sheet[data-preprinted="1"] .lh, .doc-sheet[data-preprinted="1"] .lh-rule { display:none; }
  .doc-sheet[data-preprinted="1"] .doc-body { padding-top:0; }
  ${
    prePrinted
      ? `/* الورق المطبوع مسبقًا: للتقارير وأوراق المستندات.
         أنماط المحاضر تبقى في minutes-print.js حتى لا يدخل مولّدها إلى حزمة المتصفح. */
  .sheet { padding-top:${safeTop}mm; }
  .sheet .lh, .sheet .lh-rule { display:none; }`
      : ''
  }
  .doc-title { text-align:center; color:var(--lh-ink); font-size:16pt; margin:4mm 0 1mm; }
  .doc-kind { text-align:center; font-size:9pt; color:var(--lh-gold); font-weight:700; letter-spacing:1.5px; }
  .doc-meta { display:flex; justify-content:space-between; gap:12px; font-size:8.6pt; color:#5b6577; margin:2mm 0 0; }
  .case-box { margin:3mm 0 1mm; border:.6pt solid #dbe2ef; border-radius:3mm; overflow:hidden; font-size:10pt; }
  .case-box div { display:flex; gap:2mm; padding:1.4mm 3mm; border-bottom:.5pt solid #eef1f7; }
  .case-box div:last-child { border-bottom:0; }
  .case-box b { color:var(--lh-ink); min-width:26mm; }
  .respect { margin-top:5mm; font-size:11pt; }
  .sign { margin-top:12mm; display:flex; justify-content:flex-start; }
  .sign-box { text-align:center; min-width:58mm; font-size:10pt; color:var(--lh-ink); }
  .sign-line { border-top:.5pt dashed #a9b6cf; margin-top:9mm; padding-top:1.5mm; }
  .refs { margin-top:5mm; font-size:9pt; color:#35435f; }
  .refs h3 { font-size:10pt; color:var(--lh-ink); margin:0 0 1.5mm; border-bottom:.5pt solid #e3e8f2; padding-bottom:1mm; }
  .refs ol { margin:0; padding-inline-start:5mm; }
  .refs li { margin-bottom:1.5mm; line-height:1.8; }
  .ref-quote { color:#5b6577; font-size:8.6pt; }
  .actions { text-align:center; margin:0 0 24px; }
  .actions button { background:var(--lh-ink); color:#fff; border:0; padding:10px 22px; border-radius:8px; font-size:13px; cursor:pointer; margin:0 4px; font-family:inherit; }
  ${letterheadSheetCss({ template: id, font })}
  @media print {
    body { background:#fff; }
    .doc-sheet { box-shadow:none; margin:0; width:210mm; height:297mm; min-height:297mm; page-break-after:always; break-after:page; }
    .doc-sheet:last-of-type { page-break-after:auto; break-after:auto; }
    .actions { display:none; }
    @page { size:${page}; margin:0; }
  }`;
}

/**
 * ترحيل المحتوى إلى صفحات A4 مقاسّة، مع ترقيم «الصفحة ١ من ٢» حقيقي.
 * يعمل داخل صفحة الطباعة وفي معاينة المتصفح: يُستنسخ هيكل الورقة نفسها
 * (ترويسة + تذييل) لكل صفحة، فلا تُعاد كتابة HTML الترويسة نصًّا.
 *
 * يستخدمه المستند (`.doc-sheet` / `.doc-body`) والتقارير (`.sheet.report` / `.flow`).
 * بلا `data-split-tables` تُنقل الكتل كما هي؛ ومعها تُقسَّم جداول الأقسام صفًّا صفًّا
 * ويُعاد رأس الجدول في كل صفحة بدل اقتطاع الصفوف.
 */
export const paginateScript = `
(function () {
  function num(n) { return String(n).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[+d]; }); }
  function run() {
    if (document.body.dataset.paginated === '1') return;
    var first = document.querySelector('.doc-sheet, .sheet.report');
    if (!first) return;
    var source = first.querySelector('.doc-body, .flow');
    if (!source) return;
    var splitTables = first.getAttribute('data-split-tables') === '1';
    document.body.dataset.paginated = '1';
    var template = first.cloneNode(true);
    var holder = first.parentNode;
    var pages = [];
    var body = null;
    first.remove();
    function over() { return body.scrollHeight - body.clientHeight > 2; }
    function newPage() {
      var sheet = template.cloneNode(true);
      var next = sheet.querySelector('.doc-body, .flow');
      while (next.firstChild) next.removeChild(next.firstChild);
      holder.appendChild(sheet);
      pages.push(sheet);
      body = next;
    }
    function place(node) {
      body.appendChild(node);
      if (!over()) return;
      body.removeChild(node);
      if (!body.childNodes.length) { body.appendChild(node); return; }
      newPage();
      body.appendChild(node);
    }
    function splitTable(block) {
      var table = block.querySelector('table');
      var tbody = table && table.querySelector('tbody');
      var rows = tbody ? [].slice.call(tbody.querySelectorAll('tr')) : [];
      if (!tbody || rows.length < 2) return false;
      var title = block.querySelector('h3');
      var titleText = title ? title.textContent : '';
      /* أجزاء هذا القسم: «(تابع ٢)» ثم «(تابع ٣)»… فلا يتكرر وسم متطابق.
         عدّاد محلي لأن الدالة تخدم كتلة واحدة، والنسخ كلها تُنشأ داخلها. */
      var part = 1;
      while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
      var shell = block;
      tbody.appendChild(rows.shift());
      body.appendChild(shell);
      if (over()) {
        body.removeChild(shell);
        if (body.childNodes.length) newPage();
        body.appendChild(shell);
      }
      for (var i = 0; i < rows.length; i++) {
        tbody.appendChild(rows[i]);
        if (!over()) continue;
        tbody.removeChild(rows[i]);
        newPage();
        var clone = shell.cloneNode(true);
        var cloneBody = clone.querySelector('tbody');
        while (cloneBody.firstChild) cloneBody.removeChild(cloneBody.firstChild);
        var cloneTitle = clone.querySelector('h3');
        if (cloneTitle && titleText) {
          part += 1;
          cloneTitle.textContent = titleText + ' (تابع ' + num(part) + ')';
        }
        body.appendChild(clone);
        shell = clone;
        tbody = cloneBody;
        tbody.appendChild(rows[i]);
      }
      return true;
    }
    /* جدول مستقل: يُقسَّم صفًّا صفًّا ويُعاد رأسه (thead) في كل صفحة،
       فلا يُقتطع صف في أسفل الورقة مهما طال أو تعددت أسطره. */
    function splitTableNode(table) {
      var tbody = table.tBodies && table.tBodies[0];
      if (!tbody) return false;
      var rows = [].slice.call(tbody.rows || []);
      if (rows.length < 2) return false;
      rows.forEach(function (row) { tbody.removeChild(row); });
      function freshTable() {
        var clone = table.cloneNode(true);
        var cloneBody = clone.tBodies && clone.tBodies[0];
        if (cloneBody) {
          while (cloneBody.firstChild) cloneBody.removeChild(cloneBody.firstChild);
        }
        body.appendChild(clone);
        return cloneBody;
      }
      var currentBody = tbody;
      body.appendChild(table);
      for (var i = 0; i < rows.length; i++) {
        currentBody.appendChild(rows[i]);
        if (!over()) continue;
        /* صف واحد أطول من الصفحة: يُترك كاملًا بدل اقتطاعه أو الدوران بلا نهاية */
        if (currentBody.rows.length <= 1) continue;
        currentBody.removeChild(rows[i]);
        newPage();
        currentBody = freshTable();
        currentBody.appendChild(rows[i]);
      }
      return true;
    }

    newPage();
    [].slice.call(source.childNodes).forEach(function (node) {
      if (node.nodeType === 1 && node.tagName === 'SCRIPT') return;
      if (splitTables && node.nodeType === 1) {
        if (node.tagName === 'TABLE' && splitTableNode(node)) return;
        if (splitTable(node)) return;
      }
      place(node);
    });
    for (var i = pages.length - 1; i > 0; i--) {
      if (!pages[i].querySelector('.doc-body, .flow').childNodes.length) {
        pages[i].parentNode.removeChild(pages[i]);
        pages.splice(i, 1);
      }
    }
    pages.forEach(function (sheet, i) {
      sheet.querySelectorAll('.pn').forEach(function (el) { el.textContent = num(i + 1); });
      sheet.querySelectorAll('.pt').forEach(function (el) { el.textContent = num(pages.length); });
    });
    document.body.dataset.pages = String(pages.length);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  window.addEventListener('load', run);
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-print]');
    if (b) { window.print(); }
  });
})();
`;

/** ترويسة رسمية للجمهورية/الوزارة/المحكمة — الخيار الثاني عند الطباعة */
export function officialHeaderHtml({ court = '', entity = '', reference = '', date = '' } = {}) {
  return `<header class="lh-official" dir="rtl">
    <div class="lh-official-top">الجمهورية اليمنية</div>
    <div class="lh-official-mid">وزارة العدل</div>
    ${entity ? `<div class="lh-official-entity">${esc(entity)}</div>` : ''}
    ${court ? `<div class="lh-official-court">${esc(court)}</div>` : ''}
    <div class="lh-official-rule"></div>
    <div class="lh-official-meta">
      ${reference ? `<span>المرجع: ${esc(reference)}</span>` : ''}
      ${date ? `<span>التاريخ: ${esc(date)}</span>` : ''}
    </div>
  </header>`;
}

export const OFFICIAL_HEADER_CSS = `
.lh-official { text-align:center; padding: 0 0 3mm; color:#111; font-family:'Amiri','Traditional Arabic',serif; }
.lh-official-top { font-size:11pt; font-weight:700; letter-spacing:.4px; }
.lh-official-mid { font-size:10pt; }
.lh-official-entity, .lh-official-court { font-size:12pt; font-weight:700; margin-top:1mm; }
.lh-official-rule { height:1px; background:#111; margin:3mm 0 2mm; }
.lh-official-meta { display:flex; justify-content:space-between; gap:10px; font-size:9pt; color:#333; }
`;

/** يبني مستند طباعة كاملًا (رأس + متن + تذييل + ترقيم) */
export function letterheadDocumentHtml({
  office,
  title,
  bodyHtml,
  meta = '',
  autoPrint = false,
  font = '',
  extraCss = '',
  hideActions = false,
  reference = '',
  date = '',
  prePrinted = undefined,
  topMm = undefined,
  splitTables = false,
  headerMode = 'office',
  official = {},
}) {
  const o = normalizeOffice(office);
  const blank = headerMode === 'blank';
  const paperPrePrinted = blank ? true : prePrinted === undefined ? o.paperMode === 'preprinted' : Boolean(prePrinted);
  const paperTop = topMm === undefined ? o.paperMarginMm : Math.min(80, Math.max(0, Number(topMm) || 0));
  const docDate = date === false ? '' : date || documentDate();
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title || o.name)} — ${esc(o.name)}</title>
<style>${letterheadCss({ template: o.template, font, prePrinted: paperPrePrinted, topMm: blank ? 18 : paperTop })}${OFFICIAL_HEADER_CSS}${extraCss}</style>
</head><body>
  <section class="doc-sheet"${paperPrePrinted ? ' data-preprinted="1"' : ''}${splitTables ? ' data-split-tables="1"' : ''}>
    ${
      blank
        ? ''
        : headerMode === 'official'
          ? officialHeaderHtml({ court: official.court || '', entity: official.entity || '', reference: reference || '', date: docDate })
          : letterheadHeaderHtml(o, { font, reference, date: docDate })
    }
    ${meta}
    <div class="doc-body">${bodyHtml || '<p>—</p>'}</div>
    ${blank ? '' : letterheadFooterHtml(o)}
  </section>
  ${hideActions ? '' : `<div class="actions">
    <button data-print type="button">طباعة / حفظ PDF</button>
    <div class="hint" style="font-size:11px;color:#8792a6;margin-top:8px">اختر «حفظ كـ PDF» في نافذة الطباعة لنسخة إلكترونية.</div>
  </div>`}
  <script>${paginateScript}${autoPrint ? "window.addEventListener('load',function(){setTimeout(function(){window.print()},350)});" : ''}</script>
</body></html>`;
}

/** تعداد HTML مسموح داخل المستندات المحفوظة (يمنع الحقن عند الطباعة) */
export function sanitizeDocumentHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(iframe|object|embed|link|meta)[\s\S]*?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, '')
    .replace(/<\s*(\w+)((?:\s+[^>]*)?)>/g, (m, tag) => {
      const allowed = /^(p|br|b|strong|i|em|u|s|mark|span|div|h1|h2|h3|h4|ul|ol|li|blockquote|hr|table|thead|tbody|tr|td|th|a|sup|sub|small|font)$/i;
      if (!allowed.test(tag)) return '';
      return m;
    });
}
