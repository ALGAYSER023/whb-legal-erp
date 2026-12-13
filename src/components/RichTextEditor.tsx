import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import {
  letterheadFooterHtml,
  letterheadSheetCss,
  normalizeOffice,
  OFFICIAL_HEADER_CSS,
  officialHeaderHtml,
} from '../../shared/letterhead-theme.js';
import OfficialLetterhead from './OfficialLetterhead';

export type RichTextEditorHandle = {
  insertHtml: (html: string) => void;
  focus: () => void;
  getHtml: () => string;
};

type Template = { id: string; label: string; html: string };

type Props = {
  value: string;
  onChange: (html: string) => void;
  office?: Record<string, any>;
  disabled?: boolean;
  font?: string;
  templates?: Template[];
  onOpenLibrary?: () => void;
  /** الرقم المرجعي وتاريخ المستند في عمود الترويسة الأيسر */
  reference?: string;
  date?: string;
  /** شكل الإخراج: ترويسة المكتب أو الترويسة الرسمية أو صفحة بيضاء */
  letterheadMode?: 'office' | 'official' | 'blank';
  /** اسم المحكمة/الجهة في الترويسة الرسمية */
  court?: string;
};

const FONT_FAMILIES = [
  'Traditional Arabic',
  'Simplified Arabic',
  'Amiri',
  'Cairo',
  'Sakkal Majalla',
  'Arial',
  'Tahoma',
  'Times New Roman',
];
const FONT_SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32];
const LINE_HEIGHTS = [1.3, 1.5, 1.7, 1.8, 1.9, 2.0, 2.2];

/** يستبدل أسطر النص القديم بفقرات HTML عند أول تحميل */
function toHtml(value: string) {
  const raw = String(value || '');
  if (!raw.trim()) return '<p><br></p>';
  if (/<(p|div|h[1-4]|ul|ol|li|table|br|strong|b|em|i|u|mark)\b/i.test(raw)) return raw;
  return raw
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`)
    .join('');
}

const RichTextEditor = forwardRef<RichTextEditorHandle, Props>(function RichTextEditor(
  {
    value,
    onChange,
    office,
    disabled,
    font,
    templates = [],
    onOpenLibrary,
    reference = '',
    date = '',
    letterheadMode = 'office',
    court = '',
  },
  ref
) {
  const { language, t } = useI18n();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [fontName, setFontName] = useState(font || 'Traditional Arabic');
  const [size, setSize] = useState(14);
  const [lineHeight, setLineHeight] = useState(1.9);
  const [color, setColor] = useState('#16233c');
  const [full, setFull] = useState(false);
  const o = normalizeOffice(office || {});
  const blank = letterheadMode === 'blank';

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (document.activeElement === el) return;
    const next = toHtml(value);
    if (el.innerHTML.trim() !== next.trim()) el.innerHTML = next;
  }, [value]);

  useEffect(() => {
    if (!full) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', esc);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', esc);
    };
  }, [full]);

  const emit = () => onChange(bodyRef.current?.innerHTML || '');

  /** يحفظ موضع المؤشر قبل النقر على أي زر خارج المحرر */
  const remember = () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    if (!bodyRef.current?.contains(sel.anchorNode)) return;
    savedRange.current = sel.getRangeAt(0).cloneRange();
  };

  const restore = () => {
    const el = bodyRef.current;
    if (!el) return;
    el.focus();
    const range = savedRange.current;
    if (range && el.contains(range.commonAncestorContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };

  const exec = (cmd: string, arg?: string) => {
    if (disabled) return;
    restore();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(cmd, false, arg);
    emit();
    remember();
  };

  const wrapSelection = (styles: Partial<CSSStyleDeclaration>) => {
    if (disabled) return;
    const el = bodyRef.current;
    if (!el) return;
    restore();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (range.collapsed) {
      /* بلا تحديد: يطبّق التنسيق على الكتابة التالية عبر execCommand */
      return;
    }
    const span = document.createElement('span');
    Object.assign(span.style, styles);
    try {
      range.surroundContents(span);
    } catch {
      span.appendChild(range.extractContents());
      range.insertNode(span);
    }
    sel.removeAllRanges();
    const after = document.createRange();
    after.selectNodeContents(span);
    sel.addRange(after);
    emit();
    remember();
  };

  useImperativeHandle(ref, () => ({
    insertHtml: (html: string) => {
      if (disabled) return;
      const el = bodyRef.current;
      if (!el) return;
      restore();
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      document.execCommand('insertHTML', false, html);
      emit();
      remember();
    },
    focus: () => bodyRef.current?.focus(),
    getHtml: () => bodyRef.current?.innerHTML || '',
  }));

  const insertTable = () => {
    const rows = `<tr>${'<td>&nbsp;</td>'.repeat(3)}</tr>`;
    exec('insertHTML', `<table><tbody>${rows.repeat(3)}</tbody></table><p><br></p>`);
  };

  const btn = (label: string, title: string, action: () => void, extra = '') => (
    <button
      type="button"
      className={`rte-btn ${extra}`}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={action}
      disabled={disabled}
    >
      {label}
    </button>
  );

  return (
    <div className={`rte${full ? ' rte-fullscreen' : ''}`}>
      <div className="rte-toolbar" role="toolbar" aria-label="تنسيق النص">
        <div className="rte-group">
          <select
            value={fontName}
            title="نوع الخط العربي"
            onChange={(e) => {
              setFontName(e.target.value);
              wrapSelection({ fontFamily: `'${e.target.value}', Amiri, serif` });
            }}
            disabled={disabled}
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <select
            value={size}
            title="حجم الخط"
            onChange={(e) => {
              const pt = Number(e.target.value);
              setSize(pt);
              exec('fontSize', '7');
              wrapSelection({ fontSize: `${pt}pt` });
            }}
            disabled={disabled}
          >
            {FONT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={lineHeight}
            title="تباعد الأسطر"
            onChange={(e) => {
              const lh = Number(e.target.value);
              setLineHeight(lh);
              wrapSelection({ lineHeight: String(lh) });
            }}
            disabled={disabled}
          >
            {LINE_HEIGHTS.map((l) => (
              <option key={l} value={l}>
                {l.toFixed(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="rte-group">
          {btn(language === 'en' ? 'B' : 'غ', 'عريض', () => exec('bold'), 'b')}
          {btn(language === 'en' ? 'I' : 'م', 'مائل', () => exec('italic'), 'i')}
          {btn(language === 'en' ? 'U' : 'ت', 'تسطير', () => exec('underline'), 'u')}
          {btn('S', 'يتوسطه خط', () => exec('strikeThrough'))}
          {btn(language === 'en' ? 'H' : 'ظ', 'تظليل النص', () => exec('hiliteColor', '#FDE68A'), 'hl')}
          {btn('✕', 'إزالة التظليل', () => exec('hiliteColor', 'transparent'))}
          <label className="rte-color" title="لون الخط" onMouseDown={(e) => e.preventDefault()}>
            <input
              type="color"
              value={color}
              onChange={(e) => {
                setColor(e.target.value);
                exec('foreColor', e.target.value);
              }}
              disabled={disabled}
            />
            <span style={{ color }}>A</span>
          </label>
        </div>

        <div className="rte-group">
          {btn('١.', 'ترقيم تسلسلي', () => exec('insertOrderedList'))}
          {btn('•', 'تعداد نقطي', () => exec('insertUnorderedList'))}
          {btn('⇥', 'زيادة المسافة البادئة', () => exec('indent'))}
          {btn('⇤', 'إنقاص المسافة البادئة', () => exec('outdent'))}
          {btn('❝', 'اقتباس', () => exec('formatBlock', 'blockquote'))}
          {btn('▦', 'إدراج جدول', insertTable)}
          {btn('—', 'خط فاصل', () => exec('insertHorizontalRule'))}
        </div>

        <div className="rte-group">
          {btn('⟸', 'محاذاة لليسار', () => exec('justifyLeft'))}
          {btn('⋮', 'محاذاة للوسط', () => exec('justifyCenter'))}
          {btn('⟹', 'محاذاة لليمين', () => exec('justifyRight'))}
          {btn('☰', 'ضبط كامل (Justify)', () => exec('justifyFull'), 'active')}
        </div>

        <div className="rte-group">
          {btn('↺', 'تراجع', () => exec('undo'))}
          {btn('↻', 'إعادة', () => exec('redo'))}
          {btn('⌫', 'مسح التنسيق', () => exec('removeFormat'))}
          {btn('Aa', 'عرض عادي', () => exec('formatBlock', 'p'))}
          {btn('H2', 'عنوان فرعي', () => exec('formatBlock', 'h2'))}
          {btn('H3', 'عنوان قسم', () => exec('formatBlock', 'h3'))}
        </div>

        <div className="rte-group">
          {btn(full ? '⤡' : '⤢', full ? 'إنهاء ملء الشاشة (Esc)' : 'ملء الشاشة', () => setFull((v) => !v), full ? 'active' : '')}
        </div>

        <div className="rte-group rte-templates">
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="rte-btn wide"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => exec('insertHTML', tpl.html)}
              disabled={disabled}
              title={tpl.label}
            >
              {tpl.label}
            </button>
          ))}
          {onOpenLibrary && (
            <button type="button" className="rte-btn wide lib" onMouseDown={(e) => e.preventDefault()} onClick={onOpenLibrary} disabled={disabled}>
              {t('⚖ بحث المكتبة القانونية')}
            </button>
          )}
        </div>
      </div>

      <div className="rte-scroll">
        <section
          className="rte-sheet"
          dir="rtl"
          style={blank ? { paddingTop: '18mm', paddingBottom: '18mm' } : undefined}
        >
          <style>{letterheadSheetCss({ template: o.template, font: fontName, scope: '.rte-sheet' })}</style>
          {!blank && <style>{OFFICIAL_HEADER_CSS}</style>}
          {letterheadMode === 'official' ? (
            <div dangerouslySetInnerHTML={{ __html: officialHeaderHtml({ court, reference, date }) }} />
          ) : blank ? null : (
            <OfficialLetterhead office={o} reference={reference} date={date || undefined} font={fontName} />
          )}
          <div
            ref={bodyRef}
            className="rte-body doc-body"
            dir="rtl"
            contentEditable={!disabled}
            suppressContentEditableWarning
            onInput={() => {
              emit();
              remember();
            }}
            onBlur={emit}
            onKeyUp={remember}
            onMouseUp={remember}
            style={{ fontFamily: `'${fontName}', Amiri, serif`, lineHeight }}
            data-placeholder="اكتب العريضة هنا… استخدم شريط الأدوات للتنسيق، أو أدرج مادة من المكتبة."
          />
          {!blank && (
            <div dangerouslySetInnerHTML={{ __html: letterheadFooterHtml(o, { pageLabel: false }) }} />
          )}
        </section>
      </div>
    </div>
  );
});

export default RichTextEditor;
