"""Builds two test charters with layouts that differ from the Warrenville one, plus the expected values.
Run: python3 make-layout-charters.py   (writes next to this file). The expected values are written here by hand,
NOT read back by PM Pilot code, so they are an independent check."""
import json, os
from docx import Document
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, TableStyle, Spacer
here = os.path.dirname(os.path.abspath(__file__))

# ---------------- Charter B: Word, headings differ, governance is a LIST, scope is flat lists ----------------
B = dict(
  fields={"Project":"Harbor Bridge Deck Rehabilitation","Organization":"Port Authority of Marlow County",
          "Objective":"Replace the corroded deck of the Harbor Bridge and reopen all four lanes to traffic without closing the shipping channel.",
          "Sponsor":"Maria Okafor, Director of Public Works","start":"2025-03-03","end":"2025-11-28"},
  gov=[("Executive Sponsor","Maria Okafor","approves the budget and any change above $50,000"),
       ("Project Manager","Daniel Whitfield","runs the schedule, risks and weekly reporting"),
       ("Engineer of Record","Priya Raman (Raman & Cole Engineering)","signs off structural design and inspection results"),
       ("Contractor Lead","Tomás Herrera (Bayline Construction)","directs crews and reports progress each week"),
       ("Safety Officer","Grace Liu","can stop work for any unsafe condition")],
  intro="The work covers the bridge deck and its approaches only.",
  scope=["Removal of the existing concrete deck panels","Casting and curing of new precast deck panels","Replacement of expansion joints at both abutments","Temporary traffic management during the work","Final load testing and inspection report"],
  out=["Repainting of the steel truss above the deck; this is a separate contract","Dredging or any work in the shipping channel","Changes to the approach roads beyond 200 meters"],
  constraints=["The deck must be reopened before the winter freeze in late November","Work over water is allowed only between March and October","Crews may not exceed 10 hours a day under the county noise rule"],
  assumptions=["Precast panels arrive from the plant within 6 weeks of order","The county issues the river work permit by April 1, 2025","Soil and pier surveys from 2023 are still accurate"],
  milestones=[("Design approved","2025-04-04","Priya Raman"),("Old deck removed","2025-06-13","Daniel Whitfield"),("New panels installed","2025-09-05","Priya Raman"),("Load test passed","2025-10-24","Priya Raman"),("Bridge reopened to traffic","2025-11-28","Maria Okafor")],
  milestone_dates=["April 4, 2025","June 13, 2025","September 5, 2025","October 24, 2025","November 28, 2025"],
  budget=[("Design and engineering",240000),("Deck panels and materials",1150000),("Demolition and installation crews",780000),("Traffic management",210000),("Testing and inspection",95000),("Contingency (10%)",247500)],
  total=2722500,
  thresholds=[("Change up to $10,000","Project Manager"),("Change from $10,001 to $50,000","Executive Sponsor"),("Change above $50,000 or any change to the finish date","Port Authority Board")],
  people=["Elena Petrov","Samir Haddad","Lucy Brandt","Omar Nasser"],
  cadence="Weekly, by the 3rd working day")
d = Document()
d.add_heading("Harbor Bridge Deck Rehabilitation: Project Charter", 0)
d.add_heading("Project summary", 1)
t = d.add_table(rows=1, cols=2); t.style = "Table Grid"; t.rows[0].cells[0].text = "Field"; t.rows[0].cells[1].text = "Value"
for k, v in [("Project title",B["fields"]["Project"]),("Client",B["fields"]["Organization"]),("Purpose",B["fields"]["Objective"]),("Sponsor",B["fields"]["Sponsor"]),("Start","March 3, 2025"),("Finish","November 28, 2025")]:
    r = t.add_row().cells; r[0].text = k; r[1].text = v
d.add_heading("Project Organisation", 1)
for role, holder, auth in B["gov"]: d.add_paragraph(f"{role}: {holder} — {auth}", style="List Bullet")
d.add_heading("Scope", 1); d.add_paragraph(B["intro"])
d.add_heading("Included", 2)
for x in B["scope"]: d.add_paragraph(x, style="List Bullet")
d.add_heading("Not included", 2)
for x in B["out"]: d.add_paragraph(x, style="List Bullet")
d.add_heading("Limits", 1)
for x in B["constraints"]: d.add_paragraph(x, style="List Bullet")
d.add_heading("Working assumptions", 1)
for x in B["assumptions"]: d.add_paragraph(x, style="List Bullet")
d.add_heading("Key dates", 1)
t = d.add_table(rows=1, cols=3); t.style = "Table Grid"
for i, h in enumerate(["Milestone","Target date","Signed off by"]): t.rows[0].cells[i].text = h
for (n, _, a), ds in zip(B["milestones"], B["milestone_dates"]):
    r = t.add_row().cells; r[0].text = n; r[1].text = ds; r[2].text = a
d.add_heading("Costs", 1)
t = d.add_table(rows=1, cols=2); t.style = "Table Grid"; t.rows[0].cells[0].text = "Cost item"; t.rows[0].cells[1].text = "Amount"
for n, a in B["budget"]:
    r = t.add_row().cells; r[0].text = n; r[1].text = f"${a:,}"
r = t.add_row().cells; r[0].text = "Total"; r[1].text = f"${B['total']:,}"
d.add_heading("Project team", 1)
t = d.add_table(rows=1, cols=2); t.style = "Table Grid"; t.rows[0].cells[0].text = "Name"; t.rows[0].cells[1].text = "Position"
for n, p in zip(B["people"], ["Inspector","Scheduler","Estimator","Site clerk"]):
    r = t.add_row().cells; r[0].text = n; r[1].text = p
d.add_heading("Change control", 1)
t = d.add_table(rows=1, cols=2); t.style = "Table Grid"; t.rows[0].cells[0].text = "Change"; t.rows[0].cells[1].text = "Approver"
for w, a in B["thresholds"]:
    r = t.add_row().cells; r[0].text = w; r[1].text = a
d.add_heading("Status reporting", 1)
d.add_paragraph("The Project Manager issues a status report weekly, by the 3rd working day.")
d.save(os.path.join(here, "layout-harbor-bridge.docx"))
json.dump({k: ([list(x) if isinstance(x, tuple) else x for x in v] if isinstance(v, list) else v) for k, v in B.items()}, open(os.path.join(here, "layout-harbor-bridge.expected.json"), "w"), indent=1, ensure_ascii=False)

# ---------------- Charter C: PDF only, other headings, governance table with Position | Name | Responsibilities ----------------
C = dict(
  fields={"Project":"Riverside Clinic EHR Migration","Organization":"Riverside Community Health","Objective":"Move all patient records from the old paper and spreadsheet system to one electronic health record without losing any record.","Sponsor":"Dr. Amara Singh, Chief Medical Officer","start":"2025-09-08","end":"2026-05-29"},
  gov=[("Executive Sponsor","Dr. Amara Singh","Approves scope, budget and the go-live date"),
       ("Clinical Lead","Nurse Teresa Boyd","Decides how records are checked before they are moved"),
       ("IT Manager","Jonas Lindqvist","Owns the data move and the system access rules"),
       ("Project Manager","Ravi Menon","Runs the plan, reports progress and raises risks")],
  scope=["Scanning and indexing of paper patient files","Import of the billing spreadsheet history","Training for all clinic staff","Two weeks of support after go-live"],
  out=["Replacing clinic computers or network equipment","Changing the billing rules or insurance contracts","Records older than 10 years; they stay in storage"],
  constraints=["Go-live must not fall in a flu-season week","Patient records may not leave the clinic network"],
  assumptions=["The vendor delivers the test system by October 3, 2025","Clinic staff are released for 8 hours of training each","The old spreadsheet is complete and readable"],
  milestones=[("Records inventory complete","2025-10-17","Nurse Teresa Boyd"),("Test migration passed","2026-01-30","Jonas Lindqvist"),("Staff training complete","2026-03-27","Nurse Teresa Boyd"),("Go-live","2026-04-24","Dr. Amara Singh")],
  milestone_dates=["October 17, 2025","January 30, 2026","March 27, 2026","April 24, 2026"],
  cadence="Monthly, by the 10th business day")
ss = getSampleStyleSheet(); body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=10, leading=13); h = ParagraphStyle("h", parent=ss["Heading2"], fontSize=14, spaceBefore=10, spaceAfter=4)
cell = ParagraphStyle("c", parent=body, fontSize=9, leading=11)
def tbl(rows, widths):
    T = Table([[Paragraph(str(c), cell) for c in r] for r in rows], colWidths=widths, repeatRows=1)
    T.setStyle(TableStyle([("GRID",(0,0),(-1,-1),0.6,colors.grey),("BACKGROUND",(0,0),(-1,0),colors.HexColor("#eeeeee")),("VALIGN",(0,0),(-1,-1),"TOP")])); return T
S = []
S.append(Paragraph("Riverside Clinic EHR Migration - Project Charter", ss["Title"]))
S.append(Paragraph("Overview", h)); S.append(tbl([["Item","Detail"],["Project name",C["fields"]["Project"]],["Client",C["fields"]["Organization"]],["Aim",C["fields"]["Objective"]],["Executive sponsor",C["fields"]["Sponsor"]],["Commencement date","September 8, 2025"],["Target completion","May 29, 2026"]],[130,370]))
S.append(Paragraph("Roles and Responsibilities", h)); S.append(tbl([["Position","Name","Responsibilities"]]+[[r,n,a] for r,n,a in C["gov"]],[110,120,270]))
S.append(Paragraph("Scope Statement", h)); S.append(Paragraph("In-scope", h))
for i, x in enumerate(C["scope"], 1): S.append(Paragraph(f"{i}. {x}", body))
S.append(Paragraph("Exclusions", h))
for i, x in enumerate(C["out"], 1): S.append(Paragraph(f"{i}. {x}", body))
S.append(Paragraph("Restrictions", h))
for i, x in enumerate(C["constraints"], 1): S.append(Paragraph(f"{i}. {x}", body))
S.append(Paragraph("Key assumptions", h))
for i, x in enumerate(C["assumptions"], 1): S.append(Paragraph(f"{i}. {x}", body))
S.append(Paragraph("Milestones", h)); S.append(tbl([["Milestone","Due date","Approved by"]]+[[n,ds,a] for (n,_,a),ds in zip(C["milestones"],C["milestone_dates"])],[220,130,150]))
S.append(Paragraph("Reporting", h)); S.append(Paragraph("Progress is reported monthly, by the 10th business day.", body))
SimpleDocTemplate(os.path.join(here, "layout-riverside-clinic.pdf"), pagesize=letter, leftMargin=56, rightMargin=56, topMargin=56, bottomMargin=56).build(S)
json.dump({k: ([list(x) if isinstance(x, tuple) else x for x in v] if isinstance(v, list) else v) for k, v in C.items()}, open(os.path.join(here, "layout-riverside-clinic.expected.json"), "w"), indent=1, ensure_ascii=False)
print("ok")
