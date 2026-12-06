import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import {
  letterheadFooterHtml,
  letterheadSheetCss,
  normalizeOffice,
  LETTERHEAD_FONTS,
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
};

const FONT_SIZES = [12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28];
const LINE_HEIGHTS = [1.6, 1.7, 1.8, 1.9, 2.0];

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
  { value, onChange, office, disabled, font, templates = [], onOpenLibrary, reference = '', date = '' },
  ref
) {
  const { language, t } = useI18n();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [fontName, setFontName] = useState(font || 'Traditional Arabic');
  const [size, setSize] = useState(14);
  const [lineHeight, setLineHeight] = useState(1.9);
  const [color, setColor] = useState('#16233c');
  const o = normalizeOffice(office || {});

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (document.activeElement === el) return;
    const next = toHtml(value);
    if (el.innerHTML.trim() !== next.trim()) el.innerHTML = next;
  }, [value]);

  const emit = () => onChange(bodyRef.current?.innerHTML || '');

  const exec = (cmd: string, arg?: string) => {
    if (disabled) return;
    bodyRef.current?.focus();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(cmd, false, arg);
    emit();
  };

  const wrapSelection = (styles: Partial<CSSStyleDeclaration>) => {
    if (disabled) return;
    const el = bodyRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (range.collapsed) return;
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
  };

  useImperativeHandle(ref, () => ({
    insertHtml: (html: string) => {
      if (disabled) return;
      const el = bodyRef.current;
      if (!el) return;
      el.focus();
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
    },
    focus: () => bodyRef.current?.focus(),
    getHtml: () => bodyRef.current?.innerHTML || '',
  }));

  const insertTable = () => {
    const rows = `<tr>${'<td>&nbsp;</td>'.repeat(3)}</tr>`;
    exec('insertHTML', `<table><tbody>${rows.repeat(3)}</tbody></table><p><br></p>`);
  };

  const btn = (label: string, title: string, action: () => void, extra = '') => (
    <button type="button" className={`rte-btn ${extra}`} title={title} onMouseDown={(e) => e.preventDefault()} onClick={action} disabled={disabled}>
      {label}
    </button>
  );

  return (
    <div className="rte">
      <div className="rte-toolbar" role="toolbar" aria-label="تنسيق النص">
        <div className="rte-group">
          <select
            value={fontName}
            title="نوع الخط"
            onChange={(e) => {
              setFontName(e.target.value);
              wrapSelection({ fontFamily: `'${e.target.value}', Amiri, serif` });
            }}
            disabled={disabled}
          >
            {LETTERHEAD_FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <select
            value={size}
            title="حجم الخط"
            onChange={(e) => {
              const pt = Number(e.target.value);
              setSize(pt);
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
            title="المسافة بين السطور"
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
          {btn(language === 'en' ? 'H' : 'ظ', 'تظليل النص', () => exec('hiliteColor', '#FDE68A'), 'hl')}
          {btn('✕', 'إزالة التظليل', () => exec('hiliteColor', 'transparent'))}
          <label className="rte-color" title="لون الخط">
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
          {btn('▦', 'إدراج جدول', insertTable)}
        </div>

        <div className="rte-group">
          {btn('≡', 'محاذاة لليمين', () => exec('justifyRight'))}
          {btn('⋮', 'محاذاة للوسط', () => exec('justifyCenter'))}
          {btn('☰', 'ضبط كامل (افتراضي)', () => exec('justifyFull'), 'active')}
          {btn('↺', 'تراجع', () => exec('undo'))}
          {btn('↻', 'إعادة', () => exec('redo'))}
          {btn('⌫', 'مسح التنسيق', () => exec('removeFormat'))}
        </div>

        <div className="rte-group rte-templates">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              className="rte-btn wide"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                bodyRef.current?.focus();
                document.execCommand('insertHTML', false, t.html);
                emit();
              }}
              disabled={disabled}
              title={t.label}
            >
              {t.label}
            </button>
          ))}
          {onOpenLibrary && (
            <button type="button" className="rte-btn wide lib" onClick={onOpenLibrary} disabled={disabled}>
              {t('⚖ إدراج نص مادة من المكتبة')}
            </button>
          )}
        </div>
      </div>

      <div className="rte-scroll">
        <section
          className="rte-sheet"
          dir="rtl"
          style={o.paperMode === 'preprinted' ? { paddingTop: `${o.paperMarginMm}mm` } : undefined}
        >
          {/* أنماط الورقة من نفس مولّد الطباعة (مقيّدة داخل .rte-sheet) — لا نسخة مكررة في styles.css */}
          <style>{letterheadSheetCss({ template: o.template, font: fontName, scope: '.rte-sheet' })}</style>
          <OfficialLetterhead office={o} reference={reference} date={date || undefined} font={fontName} />
          <div
            ref={bodyRef}
            className="rte-body doc-body"
            dir="rtl"
            contentEditable={!disabled}
            suppressContentEditableWarning
            onInput={emit}
            onBlur={emit}
            style={{ fontFamily: `'${fontName}', Amiri, serif`, lineHeight }}
            data-placeholder="اكتب العريضة هنا، أو أدرج قالبًا من الشريط أعلاه…"
          />
          <div dangerouslySetInnerHTML={{ __html: letterheadFooterHtml(o, { pageLabel: false }) }} />
        </section>
      </div>
    </div>
  );
});

export default RichTextEditor;
