#!/usr/bin/env python3
"""Builds public/guest-list-guide.pdf, the PDF the Import guests screen links to.

Run from the app folder:  python3 scripts/build_guest_guide.py
Needs reportlab (pip install reportlab). The column table must match fields() in src/lib/guestImport.ts;
src/lib/guideSync.test.ts fails when a heading or its wording here drifts from it.
"""
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = "public/guest-list-guide.pdf"
TEAL = colors.HexColor("#1F7A6E")
GREY = colors.HexColor("#5C6670")
LINE = colors.HexColor("#E3E6E8")

H1 = ParagraphStyle("h1", fontName="Helvetica", fontSize=22, leading=26, textColor=TEAL, spaceAfter=2)
SUB = ParagraphStyle("sub", fontName="Helvetica", fontSize=10, leading=13, textColor=GREY, spaceAfter=10)
H2 = ParagraphStyle("h2", fontName="Helvetica", fontSize=13, leading=16, textColor=TEAL, spaceBefore=12, spaceAfter=4)
P = ParagraphStyle("p", fontName="Helvetica", fontSize=9.5, leading=13, spaceAfter=4)
LIST = ParagraphStyle("list", parent=P, leftIndent=14, bulletIndent=2)
CELL = ParagraphStyle("c", fontName="Helvetica", fontSize=8.5, leading=11)
HEAD = ParagraphStyle("hd", parent=CELL, textColor=GREY)

# (heading, required, what to type, example). Keep in step with fields() in src/lib/guestImport.ts.
COLUMNS = [
    ("Name", "Required", "The alumnus's full name, at least 2 letters.", "Ravi Kumar"),
    ("Batch year", "Required", "A 4-digit year from 1984 to 2026.", "2008"),
    ("Mobile", "Required", '10 digits. "+91" in front is fine. Set the column to Text first so Excel keeps every digit.', "9876543210"),
    ("School", "Optional", "Exactly one of: School of Technology; School of Science; School of Business; School of Pharmacy; School of Law; School of Architecture; GITAM Dental College. The short form (for example \"Technology\") is also accepted. Leave blank if unknown.", "School of Technology"),
    ("Department", "Optional", "Free text. Leave blank if unknown.", "Mechanical"),
    ("Course", "Optional", "Free text, for example B.Tech or MBA. Leave blank if unknown.", "B.Tech"),
    ("Email", "Optional", "A normal email address, or blank.", "ravi@example.com"),
    ("Spouse", "Optional", "Yes, No or Maybe. Blank means No.", "Yes"),
    ("Children", "Optional", "A whole number from 0 to 6. Blank means 0.", "2"),
    ("Parents", "Optional", "A whole number from 0 to 2. Blank means 0.", "1"),
    ("Parking", "Optional", "None, 2-wheeler or 4-wheeler. Blank means None.", "4-wheeler"),
    ("Accommodation", "Optional", "Yes, No or Maybe, or blank.", "No"),
]

STEPS = [
    "In the app, tap the counter button at the top of the screen to open Account, then Import guests. Tap <b>Download the template (CSV)</b>. It is an empty sheet with the column headings already in place.",
    "Open the file in Excel or Google Sheets. Before you type any mobile numbers, select the Mobile column and set its format to Text (Excel: right-click the column, Format Cells, Text). Otherwise Excel turns long numbers into things like 9.87654E+09 and loses digits.",
    "Fill in one row per alumnus. Do not rename, reorder or delete the headings. Leave optional cells blank when you do not know the answer. The table below lists what each column accepts.",
    "Save as CSV UTF-8 (Comma delimited) (*.csv). In Excel: File, Save As, then choose that type. In Google Sheets: File, Download, Comma Separated Values (.csv).",
    "Back in the app, tap <b>Choose the filled CSV</b> and pick the file. The app lists every row that has a problem, with its row number and what to change. Fix them in your spreadsheet, save, and choose the file again. Nothing is sent to the server while there are problems.",
    "When the check is clean, choose Add or Replace (see below), then tap Import. Large lists take a few seconds.",
    "Afterwards, tap <b>Download the pass list</b> to get the pass codes and QR tokens for sending passes and printing QR codes.",
]

EXAMPLES = [
    ["Name", "Batch year", "Mobile", "School", "Course", "Spouse", "Children", "Parents", "Parking"],
    ["Ravi Kumar", "2008", "9876543210", "School of Technology", "B.Tech", "Yes", "2", "1", "4-wheeler"],
    ["Anita Rao", "1995", "+91 98765 00000", "School of Business", "MBA", "", "", "", ""],
    ["Suresh Babu", "2015", "9876500001", "Technology", "B.Tech", "Maybe", "0", "0", "2-wheeler"],
]

ADD_REPLACE = [
    "<b>Add</b> keeps the guests already in the app and adds the new ones. Use it for the first real import into an empty list, for splitting a very large file, or for late registrations.",
    "<b>Replace</b> removes every guest now in the app, then adds the file. Use it to throw away the practice guests and load the real list, or to start again after a mistake.",
    "Replace is refused once any check-in has been recorded, and once the event is marked live. This protects real scan history. While testing, clear the test activity first (the database README has the steps), then use Replace.",
    "One file can hold up to 10,000 guests. Either everything is imported or nothing is: a file with a problem never half-loads.",
]

TROUBLE = [
    "<b>Mobile shows as 9.87654E+09.</b> Excel changed the number. Set the Mobile column to Text, then type or paste the numbers again.",
    "<b>School is rejected.</b> It must match the list above (capital letters do not matter, but the spelling must).",
    "<b>Accented letters look odd.</b> Save as CSV UTF-8, not plain CSV.",
    '<b>"This looks like an example row".</b> Delete any sample rows you copied in.',
    "<b>Same mobile on two rows.</b> Not an error: both guests are created, and the second is flagged for review. An admin sees the flag on the Needs review screen (Stats) and clears it once they know whether it is two people or one guest entered twice. A husband and wife sharing a phone look the same to the app.",
    "<b>A column is skipped.</b> The app ignores columns it does not know, and tells you which.",
]


def table(rows, widths, head=True, style_extra=()):
    data = [[Paragraph(c, HEAD if (head and i == 0) else CELL) for c in r] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0)
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        *style_extra,
    ]))
    return t


def bullets(items):
    return [Paragraph(t, P, bulletText="•") for t in items]


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(GREY)
    canvas.drawString(20 * mm, 12 * mm, "Homecoming 2026 Check-in  |  Guest list import guide")
    canvas.drawRightString(A4[0] - 20 * mm, 12 * mm, "Page %d" % doc.page)
    canvas.restoreState()


def build():
    doc = SimpleDocTemplate(OUT, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=20 * mm,
                            title="Guest list import guide", author="Homecoming 2026 Check-in")
    w = A4[0] - 40 * mm
    s = [
        Paragraph("Guest list import guide", H1),
        Paragraph("Homecoming 2026 Check-in. For the organisers who load the real guest list into the app.", SUB),
        Paragraph("What this does", H2),
        Paragraph("You fill in one spreadsheet, one row per alumnus, and upload it from the app. The app checks every row first and shows you what to fix. Once the file is clean, it creates the guests and a pass code and QR code for each one. Volunteers' phones pick the new guests up the next time they sync. You need an admin account to do this.", P),
        Paragraph("Step by step", H2),
    ]
    for i, t in enumerate(STEPS, 1):
        s.append(Paragraph(t, LIST, bulletText=str(i)))
    s.append(Paragraph("The columns", H2))
    rows = [["Column", "", "What to type", "Example"]] + [[h, r, t, e] for h, r, t, e in COLUMNS]
    s.append(table(rows, [28 * mm, 17 * mm, w - 28 * mm - 17 * mm - 33 * mm, 33 * mm]))
    s.append(Paragraph("Example rows", H2))
    s.append(Paragraph("This is how three rows might look (with the headings above them in your file):", P))
    s.append(table(EXAMPLES, [24 * mm, 14 * mm, 28 * mm, 33 * mm, 14 * mm, 14 * mm, 15 * mm, 14 * mm, w - 156 * mm]))
    s.append(Spacer(1, 4))
    s.append(Paragraph("Only 9 of the 12 columns are shown. The rest (Department, Email, Accommodation) work the same way.", P))
    s.append(Paragraph("Add or Replace", H2))
    s += bullets(ADD_REPLACE)
    s.append(Paragraph("Things that commonly go wrong", H2))
    s += bullets(TROUBLE)
    s.append(Paragraph("The pass list", H2))
    s.append(Paragraph("<b>Download the pass list</b> gives a CSV of every current guest: pass code, QR token, name, batch, school, department, course, last 4 digits, spouse, children, parents, party size, parking, the full mobile and email, and the location, organisation, designation and note that volunteers entered at Event check-in (blank when nothing was entered). Use it to send passes and to print QR codes.", P))
    s.append(Paragraph("The pass list contains personal details. Keep the file on a trusted computer, share it only with the people who send the passes, and delete it when the job is done. The app records each download in the audit log, with the time and who did it.", P))
    s.append(Paragraph("Privacy", H2))
    s.append(Paragraph("Do not email the filled guest list or the pass list around, and do not upload them anywhere except this app. The app never keeps full mobile numbers or emails on volunteers' phones: phones hold only the last 4 digits. Only admins can open a full contact, and each look-up is recorded.", P))
    doc.build(s, onFirstPage=footer, onLaterPages=footer)


if __name__ == "__main__":
    build()
