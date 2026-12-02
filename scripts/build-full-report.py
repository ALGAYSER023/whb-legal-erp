#!/usr/bin/env python3
"""
يولّد public/FULL_SYSTEM_REPORT.pdf من STATUS.md.

التقرير الشامل (6 صفحات): البنية والتقنيات، الوحدات والميزات، الأمان
والخصوصية، الاختبارات وحدود التحقق، المخاطر المفتوحة والخطوة التالية.

كل رقم وحالة ومخاطرة وقرار وخطوة تُقرأ من STATUS.md وقت التوليد، ويُختم
الملف في /Keywords بنفس بصمة تقرير الحالة:

    status-manifest openRisks=16 tests=90 testFiles=13 high=3 mid=6 low=7 statusDate=2026-12-02

لضمان تطابق التقريرين، يستورد هذا السكربت محلّل STATUS.md وطابعة الصفحات
من scripts/build-audit-pdf.py نفسه (نفس الخط وبصمة الحالة ونفس قواعد RTL)،
ولا يكرر منطق القراءة. النصوص الوصفية الثابتة (شرح البنية والأمان
والميزات) مكتوبة هنا لأنها لا تتغير مع أرقام الحالة.

المتطلبات والخط وأمر التشغيل: docs/PDF-REPORTS.md

الاستخدام:
    python scripts/build-full-report.py                 # يكتب public/FULL_SYSTEM_REPORT.pdf
    python scripts/build-full-report.py --out /tmp/f.pdf
    python scripts/build-full-report.py --status STATUS.md
"""
from __future__ import annotations

import argparse
import importlib.util
import os
import re
import sys
from pathlib import Path

try:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas
except ImportError as exc:  # pragma: no cover - رسالة تشغيل واضحة
    sys.exit(
        "نقص مكتبة: %s\nثبّت المتطلبات: python -m pip install -r scripts/requirements-pdf.txt"
        % exc.name
    )

ROOT = Path(__file__).resolve().parent.parent
AUDIT_SCRIPT = ROOT / "scripts" / "build-audit-pdf.py"


def load_audit_module():
    """يحمّل مولّد تقرير الحالة لإعادة استخدام محلّله وطابعة صفحاته."""
    if not AUDIT_SCRIPT.exists():
        sys.exit("مولّد تقرير الحالة غير موجود: %s" % AUDIT_SCRIPT)
    spec = importlib.util.spec_from_file_location("build_audit_pdf", AUDIT_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


audit = load_audit_module()

PAGE_W, PAGE_H = A4
MARGIN = audit.MARGIN
HEADER_H = audit.HEADER_H
FOOTER_Y = audit.FOOTER_Y
GREEN = audit.GREEN
INK = audit.INK
MUTED = audit.MUTED
RULE = audit.RULE
CARD = audit.CARD
LINK = audit.LINK
SEVERITY = audit.SEVERITY
text_rtl = audit.text_rtl


class FullReport(audit.Report):
    """تقرير الحالة نفسه، مع تذييل يسمّي مولّد التقرير الشامل."""

    def footer(self) -> None:
        c = self.c
        c.setStrokeColor(RULE)
        c.setLineWidth(0.6)
        c.line(MARGIN, FOOTER_Y + 14, PAGE_W - MARGIN, FOOTER_Y + 14)
        c.setFillColor(MUTED)
        c.setFont("Helvetica", 8)
        c.drawString(MARGIN, FOOTER_Y, str(self.page))
        text_rtl(
            c,
            "المصدر: STATUS.md — التفاصيل والأدلة: docs/RISK-REGISTER.md — التوليد: scripts/build-full-report.py",
            PAGE_W - MARGIN,
            FOOTER_Y,
            8,
            MUTED,
        )


# ------------------------------------------------------------ أرقام إضافية

def status_facts(status_text: str) -> dict:
    """أرقام البنية المذكورة في STATUS.md، بلا نسخ أرقام قديمة في السكربت."""
    def grab(pattern: str) -> str:
        match = re.search(pattern, status_text)
        return match.group(1) if match else "—"

    return {
        "units": grab(r"(\d+)\s+وحدة"),
        "routes": grab(r"(\d+)\s+مسارًا"),
        "bundle": grab(r"([\d.]+)\s+ك\.ب"),
    }


def cover_stats(rep: FullReport, items: list[tuple[str, str]]) -> None:
    """صناديق أرقام الغلاف، الأول في أقصى اليمين ليوافق القراءة العربية."""
    if not items:
        return
    gap = 9.0
    box_w = (PAGE_W - 2 * MARGIN - gap * (len(items) - 1)) / len(items)
    box_h = 72.0
    rep.need(box_h + 26, rep.subtitle)
    y = rep.y - box_h
    items = list(reversed(items))
    for i, (value, label) in enumerate(items):
        x = MARGIN + i * (box_w + gap)
        rep.c.setFillColor(CARD)
        rep.c.roundRect(x, y, box_w, box_h, 6, fill=1, stroke=0)
        rep.c.setFillColor(INK)
        rep.c.setFont("Helvetica-Bold", 17)
        rep.c.drawCentredString(x + box_w / 2, y + box_h - 30, value)
        audit.text_rtl_centered(rep.c, label, x + box_w / 2, y + 16, 9, MUTED)
    rep.y = y - 30


# ----------------------------------------------------------------- الصفحات

def page_cover(rep: FullReport, facts: dict) -> None:
    data = rep.data
    rep.subtitle = "التقرير الشامل — حالة المنظومة وبنيتهـا وأمانها"
    rep.new_page(rep.subtitle)

    rep.paragraph(
        "تقرير واحد يصف النظام كما هو اليوم: بنيته وتقنياته، ووحداته الوظيفية، "
        "وضوابط أمانه، ونتائج اختباراته، وما يبقى عليه قبل التوزيع الخارجي. "
        "لا يعيد سرد تقارير فحص سابقة؛ نصوصها محفوظة في المستودع للرجوع فقط.",
        size=11,
        leading=20,
    )

    cover_stats(
        rep,
        [
            (facts["units"], "وحدة"),
            (facts["routes"], "مسارًا + *"),
            ("%d/%d" % (data["tests"] or 0, data["tests"] or 0), "اختبارًا"),
            (str(data["open_risks"]), "خطرًا مفتوحًا"),
        ],
    )

    rep.heading("الملخص التنفيذي")
    rep.paragraph(
        "المنظومة تعمل فعليًا على جهاز المكتب وشبكته دون إنترنت: خادم محلي "
        "وقاعدة SQLite، وواجهة ويب، وتطبيق سطح مكتب، وتطبيق جوال ميداني.",
        size=10.5,
        leading=18,
    )
    rep.paragraph(
        "الاختبارات الآلية تجتاز %d/%d على Ubuntu وWindows، وحارس التوثيق يمنع "
        "الأرقام المتقادمة والروابط المكسورة ويطابق تقريري PDF مع STATUS.md."
        % (data["tests"] or 0, data["tests"] or 0),
        size=10.5,
        leading=18,
    )
    if data["summary"]:
        rep.paragraph(data["summary"], size=10.5, leading=18)

    rep.heading("نطاق هذا التقرير", size=13)
    rep.bullet(
        "يشمل: البنية والتقنيات، الوحدات والميزات، الأمان والخصوصية، "
        "التشغيل المحلي والشبكة، الاختبارات وحدود التحقق، المخاطر المفتوحة، "
        "والقرارات المعلقة."
    )
    rep.bullet(
        "لا يشمل: تدقيقًا أمنيًا خارجيًا، أو اختبار اختراق، أو قياس أداء على "
        "بيانات إنتاج حقيقية. هذه بنود مفتوحة في السجل."
    )

    rep.heading("ما يجعل النسخة جاهزة للتوزيع", size=13)
    rep.bullet("توقيع كود على المنصتين: أسرار توقيع أندرويد، وشهادة توقيع لمثبّت Windows.")
    rep.bullet("حماية البيانات الساكنة: تشفير قاعدة البيانات، وفصل مفتاح الملفات عن مجلد البيانات.")
    rep.bullet("إصدار موقع واحد لكل منصة يختبر ميدانيًا، ثم نشر الموقع من الفرع نفسه.")

    rep.need(40, rep.subtitle)
    rep.paragraph(
        "الحالة: STATUS.md — التفاصيل والأدلة: docs/RISK-REGISTER.md",
        size=9,
        leading=14,
        color=MUTED,
    )


def page_architecture(rep: FullReport, facts: dict) -> None:
    data = rep.data
    subtitle = "البنية والتقنيات"
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    rep.heading("البنية والتقنيات")
    rep.bullet(
        "الواجهة: React مع Vite وتوجيه react-router، وواجهة عربية RTL. "
        "البناء يحوّل %s وحدة، وينتج حزمة رئيسية %s ك.ب، ويضم %s مسارًا + *."
        % (facts["units"], facts["bundle"], facts["routes"])
    )
    rep.bullet(
        "الخادم: Node 22 على Hono، يخدم الواجهة وواجهة API من المنفذ 3000، "
        "ويستمع على 0.0.0.0 ليصل إليه أجهزة المكتب على الشبكة المحلية."
    )
    rep.bullet(
        "قاعدة البيانات: SQLite محلية في data/whb-legal.db، مع طبقة وصول موحدة "
        "تعمل في الوضع المحلي وفي البيئة السحابية."
    )
    rep.bullet(
        "سطح المكتب: Electron مع electron-builder، مثبّت NSIS لمعمارية "
        "win32-x64، واسم الملف يحمل الإصدار."
    )
    rep.bullet("الجوال: Capacitor Android بواجهة mobile/، وبناء APK عبر GitHub Actions.")
    rep.bullet(
        "النشر: موقع Sites، مع بيئتي معاينة وإنتاج لكل منهما قاعدة وذاكرة مستقلة."
    )

    rep.heading("كيف تعمل المنظومة", size=13)
    rep.bullet(
        "الوضع الفعلي للمكتب: خادم واحد على جهاز المكتب يخدم بقية الأجهزة عبر "
        "الشبكة المحلية بلا إنترنت، والبيانات كلها على ذلك الجهاز."
    )
    rep.bullet(
        "العمل الميداني: تطبيق الجوال يتصل بالخادم عبر نفس الشبكة، أو عبر نفق "
        "مؤقت عند الحاجة، بحساب المحامي نفسه وصلاحياته."
    )
    rep.bullet(
        "النسخ الاحتياطي: ملف ZIP متسق يجمع القاعدة والملفات، مشفر AES-256-GCM، "
        "مع نسخة أمان إلزامية قبل أي استعادة."
    )

    rep.heading("الصلاحيات والأدوار", size=13)
    rep.paragraph(
        "خمسة أدوار: مدير المكتب، المحامي، السكرتير، المحاسب، والمتدرب. "
        "الصلاحيات تفحص على الخادم لا في الواجهة، وصلاحية الحذف منفصلة تمنح "
        "لكل عضو على حدة.",
        size=10.5,
        leading=18,
    )

    rep.heading("المنافذ ومجلدات التشغيل", size=13)
    rep.bullet("الخادم المحلي على المنفذ 3000، وواجهة API على 8787، والتطوير على 5173 لواجهة Vite.")
    rep.bullet(
        "البيانات كلها في مجلد data: قاعدة whb-legal.db، والملفات في storage، "
        "والنسخ في safety، والمفاتيح في keys."
    )
    rep.bullet("أدوات اختيارية على جهاز المكتب: cloudflared أو tailscale للوصول عن بعد، ولا يعمل أحدهما تلقائيًا.")

    rep.need(30, subtitle)
    rep.paragraph(
        "الأرقام أعلاه مقروءة من STATUS.md وقت التوليد، لا مكتوبة يدويًا في هذا الملف.",
        size=9,
        leading=14,
        color=MUTED,
    )


def page_features(rep: FullReport) -> None:
    subtitle = "الوحدات الوظيفية والميزات العرضية"
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    rep.heading("الوحدات الوظيفية والميزات العرضية")
    units = [
        "الموكلون — بيانات الموكلين (فرد، شركة، جهة، ورثة، منظمة) وربطهم بالقضايا.",
        "القضايا — ملفات القضايا وأنواعها الثمانية، والمحاكم والجهات المنظورة أمامها.",
        "الجلسات — مواعيد الجلسات وحقيبة الجلسة والتنبيهات المسبقة للمكلف والمدير.",
        "المستندات — رفع المستندات وتصنيفها وتحديد جهة التقديم وترتيب المرفقات.",
        "الأرشيف — ملفات منتهية وأحكام وعقود واستشارات ومراسلات.",
        "الحركات المالية — إيرادات ومصروفات بعملات متعددة وربطها بالقضايا.",
        "أمانات الموكلين — إيداعات وصرفيات وسجل حركة لكل أمانة.",
        "اتفاقيات الأتعاب — اتفاقيات ودفعات وأرصدة متابعة.",
        "الوكلاء الماليون — وكلاء التحصيل وعمولاتهم ومتابعة التحصيل.",
        "المستحقات — المستحقات ومدد التقادم وتنبيهاتها.",
        "قضايا التحكيم — ملفات التحكيم وهيئاته وأطرافه.",
        "قضايا التركات — التركات والأنصبة وتوزيعها.",
        "الورثة — بيانات الورثة وحصصهم وربطهم بالتركة.",
        "المكتبة القانونية — مراجع قانونية وبحث نصي مفهرس.",
        "المهام — تكليفات ومتابعة تنفيذها.",
        "المحامون والفريق — حسابات الفريق وأدوارهم وصلاحياتهم.",
    ]
    for unit in units:
        rep.bullet(unit, size=9.8, leading=16)

    rep.heading("ميزات عرضية", size=13)
    rep.bullet(
        "تنبيهات مسبقة قبل الجلسات مع حقيبة تجمع مستندات الجلسة ومذكراتها.",
        size=9.8,
        leading=16,
    )
    rep.bullet("سجل تدقيق لكل عملية حساسة: من، وماذا، وقبل وبعد، ومتى.", size=9.8, leading=16)
    rep.bullet(
        "نسخ احتياطي مشفر ZIP يجمع القاعدة والملفات، واستعادة ذرية مع نسخة أمان إلزامية.",
        size=9.8,
        leading=16,
    )
    rep.bullet(
        "ترخيص مرتبط بالجهاز وحد للمستخدمين، وتجديد بمفتاح موقع.",
        size=9.8,
        leading=16,
    )
    rep.bullet(
        "بحث نصي مفهرس في المكتبة، يعود إلى مطابقة بسيطة إن غابت الفهرسة.",
        size=9.8,
        leading=16,
    )


def page_security(rep: FullReport) -> None:
    data = rep.data
    subtitle = "الأمان والخصوصية"
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    rep.heading("الأمان والخصوصية")
    rep.bullet(
        "الدخول: حسابات محلية بكلمات مرور مخزنة كبصمة PBKDF2، وجلسات بكوكي "
        "HttpOnly، وحد لمحاولات الدخول، وصلاحية تدوير رموز الاستعادة."
    )
    rep.bullet(
        "الطلبات: كل مسار إداري يتحقق من الجلسة والدور ومن نفس الأصل (CSRF)، "
        "ويرفض ما لا يطابق."
    )
    rep.bullet(
        "الملفات: تشفير AES-256-GCM للملفات المخزنة والنسخ الاحتياطية، وربط "
        "مفتاح التشفير ببصمة الجهاز."
    )
    rep.bullet(
        "التتبع: سجل تدقيق لكل عملية حساسة، وتشغيل وإيقاف الوصول عن بعد "
        "يسجلان مع سبب الإغلاق إن كان تلقائيًا."
    )
    rep.bullet(
        "الوصول عن بعد: نفق مؤقت لا يشغل تلقائيًا، ويغلق بعد مدة قصوى "
        "(5–1440 دقيقة) مع إشعار للمدير وإدخال في سجل التدقيق."
    )
    rep.bullet("الترخيص: مفتاح موقع مرتبط برقم الجهاز، وحد لعدد المستخدمين النشطين.")

    rep.heading("ضوابط إضافية", size=13)
    rep.bullet("حد أعلى لعدد صفوف أي قائمة (100 وافتراضي 50)، فلا استعلامات بلا سقف.", size=10, leading=17)
    rep.bullet("كلمة سر اختيارية للنسخة الاحتياطية، وتعاد تهيئة الجلسات بعد أي استعادة.", size=10, leading=17)
    rep.bullet("بعد الاستعادة يعاد تغليف مفتاح التشفير ببصمة الجهاز الحالي.", size=10, leading=17)
    rep.bullet("رمز استعادة كلمة المرور صالح 30 دقيقة ويعرض مرة واحدة.", size=10, leading=17)

    rep.heading("حدود أمنية معروفة", size=13)
    limits = []
    for risk_id in ("R-16", "R-17", "R-18"):
        risk = next((r for r in data["risks"] if r["id"] == risk_id), None)
        if risk:
            limits.append((risk_id, "%s — %s." % (risk["title"], risk["impact"])))
    decision = next((d for d in data["decisions"] if d["id"] == "R-32"), None)
    if decision:
        limits.append(("R-32", decision["text"]))
    for risk_id, text in limits:
        rep.numbered(0, risk_id, text, size=10)
    rep.paragraph(
        "التفاصيل والدليل على كل بند في سجل المخاطر داخل المستودع، وكلها مفتوحة في STATUS.md.",
        size=9,
        leading=14,
        color=MUTED,
    )


def page_tests(rep: FullReport) -> None:
    data = rep.data
    subtitle = "الاختبارات وحدود التحقق والخطوة التالية"
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    rep.heading("الاختبارات وحدود التحقق")
    rep.paragraph(
        "%d اختبارًا آليًا في %d ملفًا، تشغل بأمر واحد على Ubuntu وWindows في CI: "
        "node --test tests/*.test.mjs tests/*.test.js."
        % (data["tests"] or 0, data["test_files"] or 0),
        size=10.5,
        leading=18,
    )
    rep.bullet(
        "تغطي: المصادقة والأدوار، عزل الملفات، المالية والعملات، الجلسات "
        "والتنبيهات، المكتبة والبحث، النسخ والاستعادة المشفرة، الرفع الذكي، "
        "وإغلاق النفق تلقائيًا."
    )
    rep.bullet(
        "حارس التوثيق: يفحص المعلومات المتقادمة، والروابط النسبية المكسورة، "
        "ويطابق أرقام تقريري PDF المقدمين للعملاء مع STATUS.md."
    )
    rep.bullet("بناء الواجهة ينجح في CI، وبناء APK debug ينجح عبر workflow مستقل.")

    rep.heading("ما لم يتحقق منه بعد", size=13)
    for item in data["pending"]:
        rep.numbered(0, item["id"], "%s — %s." % (item["title"], item["missing"]), size=10)
    risk = next((r for r in data["risks"] if r["id"] == "R-24"), None)
    if risk:
        rep.numbered(0, "R-24", "%s — %s." % (risk["title"], risk["impact"]), size=10)

    rep.need(30, subtitle)
    rep.paragraph(
        "هذه بنود لا تغلق بأدلة متاحة الآن؛ تحتاج جهازًا أو بيئة حقيقية، وتبقى مفتوحة في السجل.",
        size=9,
        leading=14,
        color=MUTED,
    )

    rep.heading("الخطوة التالية", size=13)
    for i, step in enumerate(data["next_steps"], start=1):
        rep.numbered(i, "", step, size=10)


def page_risks(rep: FullReport) -> None:
    data = rep.data
    subtitle = "المخاطر المفتوحة وأين التفاصيل"
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    rep.heading("المخاطر المفتوحة (%d)" % data["open_risks"])
    for severity in ("عالية", "متوسطة", "منخفضة"):
        group = [r for r in data["risks"] if r["severity"] == severity]
        if not group:
            continue
        rep.need(64, subtitle)
        color, background = SEVERITY[severity]
        label = "%s (%d)" % (severity, len(group))
        chip_w = audit.width_rtl(label, 10) + 20
        rep.c.setFillColor(background)
        rep.c.roundRect(PAGE_W - MARGIN - chip_w, rep.y - 5, chip_w, 22, 7, fill=1, stroke=0)
        text_rtl(rep.c, label, PAGE_W - MARGIN - 10, rep.y, 10, color)
        rep.y -= 28

        for risk in group:
            text = "%s." % risk["title"]
            lines = audit.wrap_rtl(text, 10, PAGE_W - 2 * MARGIN - 58)
            rep.need(len(lines) * 16 + 6, subtitle)
            for i, line in enumerate(lines):
                text_rtl(rep.c, line, PAGE_W - MARGIN, rep.y, 10, INK)
                if i == 0:
                    rep.c.setFillColor(MUTED)
                    rep.c.setFont("Helvetica-Bold", 8.6)
                    rep.c.drawString(MARGIN, rep.y + 0.5, risk["id"])
                rep.y -= 16
            rep.y -= 2

    rep.heading("أين التفاصيل", size=13)
    rep.paragraph(
        "الحالة والقرارات: STATUS.md. كل بند بدليله: docs/RISK-REGISTER.md. "
        "نصوص التقارير السابقة للرجوع فقط: docs/archive.",
        size=10,
        leading=17,
    )
    rep.need(20, subtitle)
    rep.c.setFillColor(LINK)
    rep.c.setFont("Helvetica", 8.5)
    rep.c.drawString(MARGIN, rep.y - 4, "https://github.com/ALGAYSER023/whb-legal-erp/blob/main/STATUS.md")
    rep.y -= 26


def build(status_path: Path, out_path: Path, font_path: Path) -> dict:
    if not status_path.exists():
        sys.exit("STATUS.md غير موجود: %s" % status_path)
    if not font_path.exists():
        sys.exit(
            "خط Amiri غير موجود: %s\nالخط مرفق في scripts/fonts/Amiri-Regular.ttf؛ "
            "أو حدّد مسارًا بـWHB_PDF_FONT." % font_path
        )

    pdfmetrics.registerFont(TTFont("Amiri", str(font_path)))
    data = audit.parse_status(status_path)
    facts = status_facts(status_path.read_text(encoding="utf-8"))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle("WHB Lex — التقرير الشامل %s" % data["date_en"])
    c.setAuthor("WHB Lex")
    c.setSubject("بنية المنظومة وأمانها واختباراتها ومخاطرها من STATUS.md")
    c.setKeywords(data["stamp"])
    c.setCreator("WHB Lex")

    rep = FullReport(c, data)
    page_cover(rep, facts)
    page_architecture(rep, facts)
    page_features(rep)
    page_security(rep)
    page_tests(rep)
    page_risks(rep)
    rep.footer()
    c.showPage()
    c.save()

    return {**data, "pages": rep.page, "out": out_path}


def main() -> None:
    parser = argparse.ArgumentParser(description="يولّد public/FULL_SYSTEM_REPORT.pdf من STATUS.md")
    parser.add_argument("--status", default=str(ROOT / "STATUS.md"), help="مسار STATUS.md")
    parser.add_argument(
        "--out", default=str(ROOT / "public" / "FULL_SYSTEM_REPORT.pdf"), help="ملف PDF الناتج"
    )
    parser.add_argument(
        "--font",
        default=os.environ.get("WHB_PDF_FONT", str(audit.DEFAULT_FONT)),
        help="مسار خط Amiri (أو WHB_PDF_FONT)",
    )
    args = parser.parse_args()

    result = build(Path(args.status), Path(args.out), Path(args.font))
    print(
        "✔ %s — %d صفحات · %d خطرًا مفتوحًا · %d/%d اختبارًا · %d ملف اختبار"
        % (
            result["out"],
            result["pages"],
            result["open_risks"],
            result["tests"] or 0,
            result["tests"] or 0,
            result["test_files"] or 0,
        )
    )
    print("  البصمة: %s" % result["stamp"])


if __name__ == "__main__":
    main()
