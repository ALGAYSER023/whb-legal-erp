/**
 * الترويسة الرسمية الموحّدة — ثلاثة أعمدة متوازنة من اليمين إلى اليسار.
 *
 * يمين: اسم المكتب/المحامي، الصفة القانونية، الترخيص والعنوان.
 * وسط: «بسم الله الرحمن الرحيم» أعلى ميزان العدالة الرسمي (أو شعار المكتب).
 * يسار: الهواتف والبريد، والرقم المرجعي وتاريخ المستند.
 *
 * الحقول والقيم تأتي من `letterheadHeaderModel` في shared/letterhead-theme.js،
 * وهي نفس الدالة التي يبني بها المطبوع والتصدير — فلا يختلف الشكل بين المعاينة
 * والورق. الأنماط من `letterheadSheetCss` نفسها. عند تفعيل وضع الورق المطبوع
 * مسبقًا لا تُرسم الترويسة إطلاقًا.
 */
import {
  documentDate,
  letterheadHeaderModel,
} from '../../shared/letterhead-theme.js';

export type OfficialLetterheadProps = {
  /** إعدادات المكتب كما تأتي من /api/settings */
  office: Record<string, any>;
  /** الرقم المرجعي للمستند (رقم القضية أو العريضة) */
  reference?: string;
  /** تاريخ المستند؛ الافتراضي تاريخ اليوم */
  date?: string | Date | false;
  /** خط المستند نفسه المستخدم في الطباعة */
  font?: string;
  /** تجاوز وضع الورق المطبوع مسبقًا */
  prePrinted?: boolean;
  className?: string;
};

export default function OfficialLetterhead({
  office,
  reference = '',
  date,
  font = '',
  prePrinted,
  className = '',
}: OfficialLetterheadProps) {
  const docDate = date === false ? '' : typeof date === 'string' ? date : documentDate(date || new Date());
  const model = letterheadHeaderModel(office, { reference, date: docDate, font });
  if (prePrinted === undefined ? model.printed : Boolean(prePrinted)) return null;

  const renderLine = (line: any, index: number) => (
    <div className={line.className} key={`${line.className}-${index}`}>
      {line.text ? `${line.text} ` : ''}
      {line.value ? <span dir="ltr">{line.value}</span> : null}
    </div>
  );

  return (
    <header
      className={`lh lh-${model.template}${className ? ` ${className}` : ''}`}
      dir="rtl"
      style={{ fontFamily: model.fontFamily }}
    >
      <div className="lh-basmala">بسم الله الرحمن الرحيم</div>
      <div className="lh-grid">
        <div className="lh-side lh-right">
          <div className="lh-ar">{model.name}</div>
          {(model.rightLines as any[]).map(renderLine)}
        </div>
        <div className="lh-center">
          {model.showLogo && <img className="lh-logo" src={model.logoSrc} alt="شعار المكتب" />}
          {model.showEmblem && (
            <span dangerouslySetInnerHTML={{ __html: model.emblemSvg }} />
          )}
        </div>
        <div className="lh-side lh-left">{(model.leftLines as any[]).map(renderLine)}</div>
      </div>
    </header>
  );
}
