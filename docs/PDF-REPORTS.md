# توليد تقارير PDF

تقرير الحالة [`public/AUDIT_REPORT.pdf`](../public/AUDIT_REPORT.pdf) ليس ملفًا يُحرَّر يدويًا:
يُولَّد من [`STATUS.md`](../STATUS.md) بسكربت في المستودع، ويحمل في خصائص PDF بصمة
`status-manifest` بأرقام الحالة. يقرأها [`scripts/check-docs.mjs`](../scripts/check-docs.mjs)
ويقارنها بـ`STATUS.md`، فأي تغيير في عدد المخاطر أو الاختبارات بلا إعادة توليد يُفشل الفحص.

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

python scripts/build-audit-pdf.py
node scripts/check-docs.mjs
```

على Windows حيث لا يوجد `python3`:

```powershell
python scripts\build-audit-pdf.py
```

الناتج الافتراضي `public/AUDIT_REPORT.pdf` (ثلاث صفحات: الحالة، المخاطر، القرارات وما ينتظر تحققًا).
خيارات إضافية:

```bash
python scripts/build-audit-pdf.py --out /tmp/audit.pdf   # ملف مؤقت للمعاينة
python scripts/build-audit-pdf.py --status STATUS.md     # مصدر حالة آخر
```

يطبع السكربت بعد التوليد عدد الصفحات وعدد المخاطر والاختبارات والبصمة، فتأكد أن الأرقام
تطابق `STATUS.md`. ثم شغّل `node scripts/check-docs.mjs` — إن كانت البصمة قديمة سيفشل
الفحص برسالة تحدد الرقم المخالف.

## متى تعيد التوليد

عند تغيّر أي من: عدد المخاطر المفتوحة أو توزيعها بالشدّة، عدد الاختبارات أو ملفاتها،
تاريخ الحالة، أو نص أي قسم يظهر في التقرير (الحالة الراهنة، المخاطر، قرارات المالك،
ما ينتظر تحققًا، الخطوات التالية). رتّب العمل: `STATUS.md` أولًا، ثم السكربت، ثم
`docs/RISK-REGISTER.md` إن تغيّر دليل بند.

> `public/FULL_SYSTEM_REPORT.pdf` له حارس البصمة نفسه، لكن لا مولّد له في المستودع بعد؛
> تحديثه يدوي حتى يُضاف سكربت مماثل. عند تحديثه يجب أن تبقى بصمته مطابقة لـ`STATUS.md`.
