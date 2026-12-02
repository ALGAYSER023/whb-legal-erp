#!/usr/bin/env python3
"""
يولّد public/AUDIT_REPORT.pdf من STATUS.md.

التقرير صفحة حالة للعميل (3 صفحات): الحالة الراهنة والمخاطر المفتوحة
والقرارات وما ينتظر تحققًا. كل رقم فيه يُقرأ من STATUS.md وقت التوليد،
ويُختم في /Keywords ببصمة:

    status-manifest openRisks=16 tests=90 testFiles=13 high=3 mid=6 low=7 statusDate=2026-12-02

حارس التوثيق (scripts/check-docs.mjs) يقارن هذه البصمة بـSTATUS.md، فأي
تغيير في الحالة بلا إعادة توليد يُفشل الفحص.

المتطلبات والخط وأمر التشغيل: docs/PDF-REPORTS.md

الاستخدام:
    python scripts/build-audit-pdf.py                # يكتب public/AUDIT_REPORT.pdf
    python scripts/build-audit-pdf.py --out /tmp/a.pdf
    python scripts/build-audit-pdf.py --status STATUS.md
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

try:
    import arabic_reshaper
    from bidi.algorithm import get_display
    from reportlab.lib.colors import HexColor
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
DEFAULT_FONT = ROOT / "scripts" / "fonts" / "Amiri-Regular.ttf"

PAGE_W, PAGE_H = A4
MARGIN = 50.0
HEADER_H = 96.0
FOOTER_Y = 40.0
BOTTOM_LIMIT = 78.0

GREEN = HexColor("#0F4B3A")
GREEN_LIGHT = HexColor("#A9C9BC")
INK = HexColor("#1B2B24")
MUTED = HexColor("#5C6B63")
RULE = HexColor("#D9E3DD")
CARD = HexColor("#F3F6F4")
LINK = HexColor("#1F5FA8")
SEVERITY = {
    "عالية": (HexColor("#A61B1B"), HexColor("#FBEAEA")),
    "متوسطة": (HexColor("#8A5A00"), HexColor("#FDF3E1")),
    "منخفضة": (HexColor("#2E6B47"), HexColor("#EAF4EE")),
}
MONTHS_EN = {
    "يناير": "Jan",
    "فبراير": "Feb",
    "مارس": "Mar",
    "أبريل": "Apr",
    "مايو": "May",
    "يونيو": "Jun",
    "يوليو": "Jul",
    "أغسطس": "Aug",
    "سبتمبر": "Sep",
    "أكتوبر": "Oct",
    "نوفمبر": "Nov",
    "ديسمبر": "Dec",
}
MONTHS_NUM = {name: i + 1 for i, name in enumerate(MONTHS_EN)}


# ---------------------------------------------------------------- نصوص عربية

_reshaper = arabic_reshaper.ArabicReshaper(configuration={"delete_harakat": False})
_BIDI_MARKS = "\u200e\u200f\u202a\u202b\u202c\u202d\u202e"


def shape(text: str) -> str:
    """يحوّل نصًا عربيًا إلى صورته المرئية (تشكيل الحروف + ترتيب RTL)."""
    visual = get_display(_reshaper.reshape(text), base_dir="R")
    return "".join(ch for ch in visual if ch not in _BIDI_MARKS)


def clean(text: str) -> str:
    """يزيل تنسيق Markdown من خلية أو سطر."""
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def width_rtl(text: str, size: float, font: str = "Amiri") -> float:
    return pdfmetrics.stringWidth(shape(text), font, size)


def wrap_rtl(text: str, size: float, max_width: float) -> list[str]:
    """يقسّم حسب الكلمات مع قياس النص بعد التشكيل، فلا يتجاوز العرض."""
    lines: list[str] = []
    current: list[str] = []
    for word in text.split():
        trial = " ".join(current + [word])
        if not current or width_rtl(trial, size) <= max_width:
            current.append(word)
        else:
            lines.append(" ".join(current))
            current = [word]
    if current:
        lines.append(" ".join(current))
    return lines or [""]


# ------------------------------------------------------------------ قراءة STATUS

def section(text: str, heading: str) -> str:
    """نص قسم Markdown من عنوانه حتى العنوان التالي."""
    match = re.search(rf"^## {re.escape(heading)}\s*$(.*?)(?=^## |\Z)", text, re.M | re.S)
    return match.group(1) if match else ""


def table_rows(block: str, columns: int) -> list[list[str]]:
    rows = []
    for line in block.splitlines():
        line = line.strip()
        if not line.startswith("|"):
            continue
        cells = [clean(c) for c in line.strip("|").split("|")]
        if len(cells) != columns:
            continue
        if cells[0] in ("الطبقة", "المعرف") or set(cells[0]) <= {"-", ":"}:
            continue
        rows.append(cells)
    return rows


def parse_status(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")

    date_raw = (re.search(r"\*\*التاريخ:\*\*\s*([^·\n]+)", text) or [None, ""])[1].strip()
    day = re.search(r"(\d{1,2})", date_raw)
    year = re.search(r"(\d{4})", date_raw)
    month_name = next((n for n in MONTHS_EN if n in date_raw), None)
    day = int(day.group(1)) if day else 1
    year = int(year.group(1)) if year else 1970
    month = MONTHS_NUM.get(month_name, 1) if month_name else 1
    status_date = f"{year:04d}-{month:02d}-{day:02d}"
    date_en = f"{day} {MONTHS_EN.get(month_name, '')} {year}".strip()

    branch = (re.search(r"\*\*الفرع:\*\*\s*`([^`]+)`", text) or [None, "main"])[1]
    version = (re.search(r"\*\*الإصدار:\*\*\s*([\d.]+)", text) or [None, "1.0.0"])[1]

    summary_match = re.search(r"\*\*الخلاصة:\*\*\s*(.+?)(?=\n\s*\n|\n## )", text, re.S)
    summary = clean(summary_match.group(1)) if summary_match else ""

    state_rows = table_rows(section(text, "الحالة الراهنة"), 3)

    risks: list[dict] = []
    open_section = section(text, "المخاطر المفتوحة (16)")
    if not open_section:
        open_section = re.search(r"^## المخاطر المفتوحة[^\n]*$(.*?)(?=^## )", text, re.M | re.S)
        open_section = open_section.group(1) if open_section else ""
    for block in re.split(r"^### ", open_section, flags=re.M)[1:]:
        head, _, body = block.partition("\n")
        sev_match = re.match(r"(عالية|متوسطة|منخفضة)\s*\((\d+)\)", head.strip())
        if not sev_match:
            continue
        severity, declared = sev_match.group(1), int(sev_match.group(2))
        rows = table_rows(body, 3)
        for risk_id, title, impact in rows:
            risks.append(
                {
                    "id": risk_id,
                    "title": title,
                    "impact": impact,
                    "severity": severity,
                    "declared": declared,
                }
            )

    decisions = []
    for line in section(text, "قرارات المالك").splitlines():
        match = re.match(r"\s*\d+\.\s+\*\*(R-\d+)\*\*\s+(.+)", line)
        if match:
            decisions.append({"id": match.group(1), "text": clean(match.group(2))})

    pending = [
        {"id": r[0], "title": r[1], "missing": r[2]}
        for r in table_rows(section(text, "ينتظر تحققًا"), 3)
    ]

    next_steps = []
    for line in section(text, "الخطوة التالية").splitlines():
        match = re.match(r"\s*\d+\.\s+(.+)", line)
        if match:
            next_steps.append(clean(match.group(1)))

    tests_row = next((l for l in text.splitlines() if l.startswith("| الاختبارات في CI")), "")
    tests_match = re.search(r"(\d+)\s*/\s*(\d+)", tests_row)
    tests = int(tests_match.group(1)) if tests_match and tests_match.group(1) == tests_match.group(2) else None
    files_match = re.search(r"(\d+)\s+ملف اختبار", text)
    test_files = int(files_match.group(1)) if files_match else None

    heading = re.search(r"## المخاطر المفتوحة \((\d+)\)", text)
    open_risks = int(heading.group(1)) if heading else len(risks)

    counts = {key: 0 for key in SEVERITY}
    for risk in risks:
        counts[risk["severity"]] += 1

    stamp = "status-manifest openRisks=%d tests=%d testFiles=%d high=%d mid=%d low=%d statusDate=%s" % (
        open_risks,
        tests or 0,
        test_files or 0,
        counts["عالية"],
        counts["متوسطة"],
        counts["منخفضة"],
        status_date,
    )

    return {
        "date_en": date_en,
        "status_date": status_date,
        "branch": branch,
        "version": version,
        "summary": summary,
        "state_rows": state_rows,
        "risks": risks,
        "open_risks": open_risks,
        "declared": {r["severity"]: r["declared"] for r in risks},
        "counts": counts,
        "tests": tests,
        "test_files": test_files,
        "decisions": decisions,
        "pending": pending,
        "next_steps": next_steps,
        "stamp": stamp,
    }


# ------------------------------------------------------------------- الرسم

class Report:
    def __init__(self, c: canvas.Canvas, data: dict):
        self.c = c
        self.data = data
        self.page = 0
        self.y = 0.0

    # رأس الصفحة
    def header(self, subtitle: str) -> None:
        c = self.c
        c.setFillColor(GREEN)
        c.rect(0, PAGE_H - HEADER_H, PAGE_W, HEADER_H, fill=1, stroke=0)
        c.setFillColor(HexColor("#FFFFFF"))
        c.setFont("Helvetica-Bold", 19)
        c.drawString(MARGIN, PAGE_H - 44, "WHB Lex")
        text_rtl(c, "وَهْب ليكس", PAGE_W - MARGIN, PAGE_H - 46, 20, HexColor("#FFFFFF"))
        text_rtl(c, subtitle, PAGE_W - MARGIN, PAGE_H - 72, 10, GREEN_LIGHT)
        c.setFillColor(GREEN_LIGHT)
        c.setFont("Helvetica", 8.5)
        c.drawString(
            MARGIN,
            PAGE_H - 72,
            "%s · v%s · %s" % (self.data["date_en"], self.data["version"], self.data["branch"]),
        )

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
            "المصدر: STATUS.md — التفاصيل والأدلة: docs/RISK-REGISTER.md — التوليد: scripts/build-audit-pdf.py",
            PAGE_W - MARGIN,
            FOOTER_Y,
            8,
            MUTED,
        )

    def new_page(self, subtitle: str) -> None:
        if self.page:
            self.footer()
            self.c.showPage()
        self.page += 1
        self.header(subtitle)
        self.y = PAGE_H - HEADER_H - 42

    def need(self, height: float, subtitle: str) -> None:
        if self.y - height < BOTTOM_LIMIT:
            self.new_page(subtitle)

    # عناصر
    def heading(self, text: str, size: float = 14.5) -> None:
        self.need(size + 40, getattr(self, "subtitle", ""))
        self.y -= 8
        text_rtl(self.c, text, PAGE_W - MARGIN, self.y, size, GREEN)
        self.y -= size + 4
        self.c.setStrokeColor(RULE)
        self.c.setLineWidth(0.8)
        self.c.line(PAGE_W - MARGIN, self.y, PAGE_W - MARGIN - 90, self.y)
        self.y -= 12

    def paragraph(self, text: str, size: float = 10.5, leading: float = 18.5,
                  color=INK, max_width: float | None = None, indent: float = 0) -> None:
        max_width = max_width or (PAGE_W - 2 * MARGIN - indent)
        for line in wrap_rtl(text, size, max_width):
            self.need(leading, getattr(self, "subtitle", ""))
            text_rtl(self.c, line, PAGE_W - MARGIN, self.y, size, color)
            self.y -= leading
        self.y -= 4

    def bullet(self, text: str, size: float = 10.5, leading: float = 18.5,
               color=INK, marker_color=GREEN) -> None:
        indent = 16
        lines = wrap_rtl(text, size, PAGE_W - 2 * MARGIN - indent)
        first = True
        for line in lines:
            self.need(leading, getattr(self, "subtitle", ""))
            text_rtl(self.c, line, PAGE_W - MARGIN, self.y, size, color)
            if first:
                self.c.setFillColor(marker_color)
                self.c.circle(PAGE_W - MARGIN + 6, self.y + 3.5, 1.8, fill=1, stroke=0)
                first = False
            self.y -= leading
        self.y -= 4

    def numbered(self, number: int, risk_id: str, text: str, size: float = 10.5) -> None:
        leading = 18.5
        indent = 76
        lines = wrap_rtl(text, size, PAGE_W - 2 * MARGIN - indent)
        first = True
        for line in lines:
            self.need(leading, getattr(self, "subtitle", ""))
            text_rtl(self.c, line, PAGE_W - MARGIN, self.y, size, INK)
            if first:
                self.c.setFillColor(GREEN)
                self.c.setFont("Helvetica-Bold", 9)
                self.c.drawString(MARGIN, self.y + 1, risk_id)
                first = False
            self.y -= leading
        self.y -= 6

    def stats(self) -> None:
        data = self.data
        items = [
            ("%d/%d" % (data["tests"] or 0, data["tests"] or 0), "اختبارًا في CI"),
            (str(data["open_risks"]), "خطرًا مفتوحًا"),
            (str(data["test_files"] or 0), "ملف اختبار"),
            (str(len(data["decisions"])), "قرارات مالك"),
        ]
        gap = 9.0
        box_w = (PAGE_W - 2 * MARGIN - gap * 3) / 4
        box_h = 72.0
        self.need(box_h + 26, getattr(self, "subtitle", ""))
        y = self.y - box_h
        # الصندوق الأول يُرسم في أقصى اليمين ليوافق ترتيب القراءة العربي
        items.reverse()
        for i, (value, label) in enumerate(items):
            x = MARGIN + i * (box_w + gap)
            self.c.setFillColor(CARD)
            self.c.roundRect(x, y, box_w, box_h, 6, fill=1, stroke=0)
            self.c.setFillColor(INK)
            self.c.setFont("Helvetica-Bold", 17)
            self.c.drawCentredString(x + box_w / 2, y + box_h - 30, value)
            text_rtl_centered(self.c, label, x + box_w / 2, y + 16, 9, MUTED)
        self.y = y - 30


def text_rtl(c: canvas.Canvas, text: str, right_x: float, y: float, size: float, color) -> None:
    c.setFillColor(color)
    c.setFont("Amiri", size)
    c.drawRightString(right_x, y, shape(text))


def text_rtl_centered(c: canvas.Canvas, text: str, x: float, y: float, size: float, color) -> None:
    c.setFillColor(color)
    c.setFont("Amiri", size)
    c.drawCentredString(x, y, shape(text))


# ------------------------------------------------------------------- الصفحات

def page_one(rep: Report) -> None:
    data = rep.data
    rep.subtitle = "حالة المشروع — لا تقرير فحص تاريخي"
    rep.new_page(rep.subtitle)

    rep.heading("الحالة الراهنة")
    for layer, state, evidence in data["state_rows"]:
        rep.bullet("%s: %s — %s." % (layer, state, evidence))

    rep.stats()

    rep.heading("ما يحتاج قرارًا الآن")
    for step in data["next_steps"][:3]:
        rep.bullet(step)

    rep.heading("الخلاصة")
    if data["summary"]:
        rep.paragraph(data["summary"])

    rep.need(30, rep.subtitle)
    rep.paragraph(
        "هذه الصفحة تعرض الحالة والمخاطر فقط. لا تكرر سرد التقارير القديمة؛ نصها الكامل محفوظ في المستودع تحت docs/archive.",
        size=9,
        leading=14,
        color=MUTED,
    )


def page_risks(rep: Report) -> None:
    data = rep.data
    subtitle = "المخاطر المفتوحة — %d بندًا بحسب الشدّة" % data["open_risks"]
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    order = ["عالية", "متوسطة", "منخفضة"]
    for severity in order:
        group = [r for r in data["risks"] if r["severity"] == severity]
        if not group:
            continue
        rep.need(64, subtitle)
        color, background = SEVERITY[severity]
        label = "%s (%d)" % (severity, len(group))
        chip_w = width_rtl(label, 10) + 20
        rep.c.setFillColor(background)
        rep.c.roundRect(PAGE_W - MARGIN - chip_w, rep.y - 5, chip_w, 22, 7, fill=1, stroke=0)
        text_rtl(rep.c, label, PAGE_W - MARGIN - 10, rep.y, 10, color)
        rep.y -= 30

        for risk in group:
            text = "%s — %s." % (risk["title"], risk["impact"])
            lines = wrap_rtl(text, 10.2, PAGE_W - 2 * MARGIN - 58)
            rep.need(len(lines) * 17 + 10, subtitle)
            for i, line in enumerate(lines):
                text_rtl(rep.c, line, PAGE_W - MARGIN, rep.y, 10.2, INK)
                if i == 0:
                    rep.c.setFillColor(MUTED)
                    rep.c.setFont("Helvetica-Bold", 8.6)
                    rep.c.drawString(MARGIN, rep.y + 0.5, risk["id"])
                rep.y -= 17
            rep.y -= 6


def page_decisions(rep: Report) -> None:
    data = rep.data
    subtitle = "القرارات وما ينتظر تحققًا"
    rep.subtitle = subtitle
    rep.new_page(subtitle)

    rep.heading("قرارات المالك")
    for i, decision in enumerate(data["decisions"], start=1):
        rep.numbered(i, decision["id"], decision["text"])

    rep.heading("ينتظر تحققًا")
    for item in data["pending"]:
        rep.numbered(0, item["id"], "%s — %s." % (item["title"], item["missing"]))

    rep.heading("أين التفاصيل")
    rep.paragraph(
        "الحالة والمخاطر والقرارات في STATUS.md، وكل بند بدليله من الكود أو CI أو تشغيل محدد في RISK-REGISTER.md داخل docs، والتقارير القديمة محفوظة كما هي في مجلد archive للرجوع لا للحالة.",
        size=10,
        leading=17,
    )
    rep.need(20, subtitle)
    rep.c.setFillColor(LINK)
    rep.c.setFont("Helvetica", 8.5)
    rep.c.drawString(MARGIN, rep.y - 4, "https://github.com/ALGAYSER023/whb-legal-erp/blob/main/STATUS.md")
    rep.y -= 32

    rep.heading("متى تحدث هذه الصفحة")
    rep.bullet("عند إغلاق بند خطر أو تغير حالته — يحدث STATUS.md والسجل أولًا ثم هذه الصفحة.")
    rep.bullet("عند إصدار نسخة موقعة أو نشر الموقع — تتغير أرقام الحالة والتواريخ.")
    rep.bullet("عند تغيير قرار مالك — لأن القرار يغير ما يبلغ للعميل.")
    rep.need(40, subtitle)
    rep.paragraph(
        "تحدث هذه الصفحة من STATUS.md مع كل دفعة تغييرات تغلق بندًا أو تغير حالة. عند أي تعارض، المعتمد هو STATUS.md.",
        size=9,
        leading=14,
        color=MUTED,
    )


def build(status_path: Path, out_path: Path, font_path: Path) -> dict:
    if not status_path.exists():
        sys.exit("STATUS.md غير موجود: %s" % status_path)
    if not font_path.exists():
        sys.exit(
            "خط Amiri غير موجود: %s\nالخط مرفق في scripts/fonts/Amiri-Regular.ttf؛ "
            "أو حدّد مسارًا بـWHB_PDF_FONT." % font_path
        )

    pdfmetrics.registerFont(TTFont("Amiri", str(font_path)))
    data = parse_status(status_path)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle("WHB Lex — حالة المشروع %s" % data["date_en"])
    c.setAuthor("WHB Lex")
    c.setSubject("الحالة الراهنة والمخاطر المفتوحة من STATUS.md")
    c.setKeywords(data["stamp"])
    c.setCreator("WHB Lex")

    rep = Report(c, data)
    page_one(rep)
    page_risks(rep)
    page_decisions(rep)
    rep.footer()
    c.showPage()
    c.save()

    return {**data, "pages": rep.page, "out": out_path}


def main() -> None:
    parser = argparse.ArgumentParser(description="يولّد public/AUDIT_REPORT.pdf من STATUS.md")
    parser.add_argument("--status", default=str(ROOT / "STATUS.md"), help="مسار STATUS.md")
    parser.add_argument("--out", default=str(ROOT / "public" / "AUDIT_REPORT.pdf"), help="ملف PDF الناتج")
    parser.add_argument(
        "--font",
        default=os.environ.get("WHB_PDF_FONT", str(DEFAULT_FONT)),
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
