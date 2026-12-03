"""Two small documents that disagree, and a PDF with an image-only page. Values are written by hand here."""
import os
from docx import Document
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__))
def tbl(doc, rows):
    t = doc.add_table(rows=len(rows), cols=len(rows[0])); t.style = "Table Grid"
    for i, r in enumerate(rows):
        for j, v in enumerate(r): t.cell(i, j).text = v
# the charter
d = Document(); d.add_heading("Quayside Terminal Upgrade - Project Charter", 1)
d.add_heading("Project Overview", 2)
tbl(d, [["Field", "Value"], ["Project Name", "Quayside Terminal Upgrade"], ["Organization", "Marlow Harbour Authority"], ["Start Date", "March 1, 2027"], ["End Date", "November 30, 2027"], ["Selected Vendor", "Tidewater Systems Ltd."], ["Sponsor", "Helen Ortiz"]])
d.add_heading("Budget", 2)
tbl(d, [["Budget line", "Amount"], ["Crane controls", "$400,000"], ["Gate systems", "$250,000"], ["Total", "$650,000"]])
d.add_heading("Constraints", 2)
d.add_paragraph("The terminal stays open to ships during the work.", style="List Bullet")
d.save(os.path.join(here, "conflict-charter.docx"))
# the older RFP
r = Document(); r.add_heading("Request for Proposals - Terminal Upgrade", 1)
r.add_heading("Project Overview", 2)
tbl(r, [["Field", "Value"], ["Project Name", "Quayside Terminal Upgrade"], ["Organization", "Marlow Harbour Authority"], ["Start Date", "March 1, 2018"], ["End Date", "November 30, 2018"], ["Selected Vendor", "Harbourlink Inc."]])
r.add_heading("Budget", 2)
tbl(r, [["Budget line", "Amount"], ["Crane controls", "$300,000"], ["Gate systems", "$200,000"], ["Total", "$500,000"]])
r.save(os.path.join(here, "conflict-rfp.docx"))
# a PDF whose second page is only a picture
img = os.path.join(here, "_scan.png"); Image.new("RGB", (400, 200), (200, 200, 200)).save(img)
c = canvas.Canvas(os.path.join(here, "scanned-page.pdf"), pagesize=letter)
c.setFont("Helvetica", 12); c.drawString(72, 700, "Project Overview"); c.drawString(72, 680, "This first page has real text that can be read reliably by the tool.")
c.drawString(72, 660, "Project Name: Quayside Terminal Upgrade and some more words to pass the length check.")
c.showPage(); c.drawImage(img, 72, 400, 400, 200); c.showPage(); c.save(); os.remove(img)
