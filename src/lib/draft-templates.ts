/**
 * قوالب العرائض والمذكرات القضائية اليمنية — هيكل جاهز يُدرج في المحرر.
 * كل القيم تُجلب من القضية ومن بيانات المكتب، ولا اسم مكتب ثابت في الكود.
 */

export type TemplateContext = {
  kind?: string;
  court?: string;
  caseNumber?: string;
  subject?: string;
  clientName?: string;
  opponentName?: string;
  lawyerName?: string;
  officeName?: string;
};

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const dots = (v?: string) => esc(v && String(v).trim() ? v : '................');

/* البسملة جزء من الترويسة الرسمية الآن — لا تُكرّر في متن القوالب */
const basmala = '';

function parties(ctx: TemplateContext) {
  return `<p class="parties">المدعي / ${dots(ctx.clientName)}</p>
<p class="parties">المدعى عليه / ${dots(ctx.opponentName)}</p>`;
}

function greeting(ctx: TemplateContext) {
  return `<p class="greeting">صاحب الفضيلة العلامة / رئيس محكمة ${dots(ctx.court)} المحترم</p>
<p class="greeting">سلام الله عليكم ورحمته وبركاته وبعد ،،،</p>
<p class="greeting">بكل الاحترام والتقدير نتقدم أمام عدالة المحكمة الموقرة بهذه الدعوى بالموضوع المشار إليه أعلاه ونوجزها بالآتي :-</p>`;
}

function signature(ctx: TemplateContext) {
  return `<p class="sign-off">وتقبلوا خالص التحية ،،،</p>
<p class="sign-off">مقدّم العريضة / ${dots(ctx.lawyerName)}</p>
<p>${esc(ctx.officeName || '')}</p>`;
}

/** عريضة دعوى أمام المحكمة */
export function lawsuitTemplate(ctx: TemplateContext) {
  const courtLine = `(( لدى محكمة ${dots(ctx.court)} ))`;
  return `${basmala}
<p class="court-line">${courtLine}</p>
<p class="subject-line">الموضوع / ${dots(ctx.subject)}</p>
${parties(ctx)}
${greeting(ctx)}
<p class="section-head">أولاً / الوقائع :-</p>
<p>…………</p>
<p class="section-head">ثانياً / الأسباب والأسانيد القانونية :-</p>
<p>…………</p>
<blockquote>«…………»</blockquote>
<p class="section-head">ثالثاً / الطلبات :-</p>
<p>١- …………</p>
<p>٢- …………</p>
<p>٣- …………</p>
${signature(ctx)}`;
}

/** مذكرة دفع ورد */
export function defenseTemplate(ctx: TemplateContext) {
  return `${basmala}
<p class="court-line">(( لدى محكمة ${dots(ctx.court)} ))</p>
<p class="subject-line">الموضوع / مذكرة دفع ورد في القضية رقم ${dots(ctx.caseNumber)}</p>
${parties(ctx)}
${greeting(ctx)}
<p class="section-head">أولاً / الوقائع :-</p>
<p>…………</p>
<p class="section-head">ثانياً / الدفوع والأسانيد القانونية :-</p>
<p>١- …………</p>
<blockquote>«…………»</blockquote>
<p class="section-head">ثالثاً / الطلبات :-</p>
<p>١- …………</p>
<p>٢- …………</p>
${signature(ctx)}`;
}

/** مذكرة استئناف أو طعن بالنقض */
export function appealTemplate(ctx: TemplateContext) {
  return `${basmala}
<p class="court-line">(( لدى محكمة الاستئناف / المحكمة العليا — الدائرة ………… ))</p>
<p class="subject-line">الموضوع / مذكرة استئناف الحكم رقم ${dots(ctx.caseNumber)}</p>
${parties(ctx)}
${greeting(ctx)}
<p class="section-head">أولاً / وقائع الدعوى والحكم المستأنف :-</p>
<p>…………</p>
<p class="section-head">ثانياً / أسباب الاستئناف :-</p>
<p>١- …………</p>
<p>٢- …………</p>
<blockquote>«…………»</blockquote>
<p class="section-head">ثالثاً / الطلبات :-</p>
<p>١- قبول الاستئناف شكلًا.</p>
<p>٢- …………</p>
${signature(ctx)}`;
}

/** مذكرة تحكيم */
export function arbitrationTemplate(ctx: TemplateContext) {
  return `${basmala}
<p class="court-line">(( لدى المحكم الأخ / ${dots(ctx.lawyerName)} المحترم ))</p>
<p class="subject-line">الموضوع / مذكرة في التحكيم رقم ${dots(ctx.caseNumber)}</p>
${parties(ctx)}
${greeting(ctx)}
<p class="section-head">أولاً / الوقائع :-</p>
<p>…………</p>
<p class="section-head">ثانياً / الأسباب والأسانيد :-</p>
<p>…………</p>
<p class="section-head">ثالثاً / الطلبات :-</p>
<p>١- …………</p>
${signature(ctx)}`;
}

/** يبني قائمة القوالب المتاحة في شريط المحرر */
export function editorTemplates(ctx: TemplateContext) {
  const c = { ...ctx, officeName: ctx.officeName || '' };
  return [
    { id: 'lawsuit', label: 'قالب عريضة دعوى', html: lawsuitTemplate(c) },
    { id: 'defense', label: 'قالب مذكرة دفع ورد', html: defenseTemplate(c) },
    { id: 'appeal', label: 'قالب استئناف / نقض', html: appealTemplate(c) },
    { id: 'arbitration', label: 'قالب مذكرة تحكيم', html: arbitrationTemplate(c) },
  ];
}
