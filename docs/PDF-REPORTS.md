# توليد تقارير PDF

تقريرا العميل [`public/AUDIT_REPORT.pdf`](../public/AUDIT_REPORT.pdf) و[`public/FULL_SYSTEM_REPORT.pdf`](../public/FULL_SYSTEM_REPORT.pdf)
ليسا ملفين يُحرَّران يدويًا: كلاهما يُولَّد من [`STATUS.md`](../STATUS.md) بسكربت في المستودع،
ويحمل في خصائص PDF بصمة `status-manifest` بأرقام الحالة:

```
status-manifest openRisks=16 tests=104 testFiles=15 high=3 mid=6 low=7 statusDate=2026-12-02
```

يقرأها [`scripts/check-docs.mjs`](../scripts/check-docs.mjs) ويقارنها بـ`STATUS.md`، فأي تغيير
في عدد المخاطر أو الاختبارات بلا إعادة توليد يُفشل الفحص.

| التقرير | المولّد | المحتوى |
|---|---|---|
| `AUDIT_REPORT.pdf` | [`scripts/build-audit-pdf.py`](../scripts/build-audit-pdf.py) | 4 صفحات: الحالة، المخاطر، القرارات وما ينتظر تحققًا |
| `FULL_SYSTEM_REPORT.pdf` | [`scripts/build-full-report.py`](../scripts/build-full-report.py) | 6 صفحات: البنية والتقنيات، الوحدات والميزات، الأمان، الاختبارات والخطوة التالية، المخاطر |

يستورد مولّد التقرير الشامل محلّل `STATUS.md` وطابعة الصفحات من مولّد تقرير الحالة نفسه،
فالبصمة والخط وقواعد العربية RTL مصدرها كود واحد. النصوص الوصفية الثابتة (شرح البنية
والأمان والميزات) مكتوبة داخل `build-full-report.py`، وكل رقم أو مخاطرة أو قرار أو خطوة
تُقرأ من `STATUS.md` وقت التوليد.

## ما يلزم

- Python 3.10 أو أحدث.
- مكتبات Python المثبّتة في [`scripts/requirements-pdf.txt`](../scripts/requirements-pdf.txt)
  (`reportlab` و`arabic-reshaper` و`python-bidi`) — كلها مفتوحة المصدر ومثبّتة الإصدار.
- خط **Amiri Regular** مرفق في المستودع: [`scripts/fonts/Amiri-Regular.ttf`](../scripts/fonts/Amiri-Regular.ttf)،
  برخصة SIL Open Font License 1.1 في [`scripts/fonts/OFL.txt`](../scripts/fonts/OFL.txt).
  لا حاجة لتنزيل خط من أي مصدر خارجي. لتجاوز الخط المرفق استخدم `--font` أو متغير البيئة `WHB_PDF_FONT`.

## التشغيل

من جذر المشروع:

```bash
python -m venv .venv-pdf
. .venv-pdf/bin/activate          # Windows: .venv-pdf\Scripts\activate
python -m pip install -r scripts/requirements-pdf.txt

python scripts/build-audit-pdf.py       # public/AUDIT_REPORT.pdf
python scripts/build-full-report.py     # public/FULL_SYSTEM_REPORT.pdf
node scripts/check-docs.mjs
```

على Windows حيث لا يوجد `python3`:

```powershell
python scripts\build-audit-pdf.py
python scripts\build-full-report.py
```

خيارات إضافية متاحة في السكربتين:

```bash
python scripts/build-full-report.py --out /tmp/full.pdf   # ملف مؤقت للمعاينة
python scripts/build-full-report.py --status STATUS.md    # مصدر حالة آخر
python scripts/build-full-report.py --font /path/Amiri-Regular.ttf
```

يطبع كل سكربت بعد التوليد عدد الصفحات وعدد المخاطر والاختبارات والبصمة، فتأكد أن الأرقام
تطابق `STATUS.md`. ثم شغّل `npm run docs:check` — يبني الواجهة ويمنع تسلّل علامات مولّد
طباعة المحضر إلى `dist`، ثم يفحص التوثيق؛ وإن كانت بصمة أحد التقريرين قديمة سيفشل الفحص
برسالة تحدد الملف والرقم المخالف. أما `node scripts/check-docs.mjs` فيبدأ دائمًا بحارس
الحزمة (أي يبني الواجهة) قبل فحص التوثيق؛ لفحص `dist` الحالي بلا إعادة بناء استخدم
`node scripts/check-bundle.mjs --no-build`.

## متى تعيد التوليد

عند تغيّر أي من: عدد المخاطر المفتوحة أو توزيعها بالشدّة، عدد الاختبارات أو ملفاتها،
تاريخ الحالة، أو نص أي قسم يظهر في التقرير (الحالة الراهنة، المخاطر، قرارات المالك،
ما ينتظر تحققًا، الخطوات التالية). رتّب العمل: `STATUS.md` أولًا، ثم السكربتين، ثم
`docs/RISK-REGISTER.md` إن تغيّر دليل بند.

> كلا التقريرين محكوم بنفس بصمة `status-manifest`؛ أي تعديل في `STATUS.md` يوجب إعادة
> توليد التقريرين معًا، وإلا فشل `node scripts/check-docs.mjs`.
