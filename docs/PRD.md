# PM Pilot: Product Requirements Document

**Owner:** Ashok Nath Muthuppandy
**Status:** Draft for review
**Last updated:** December 29, 2026
**Current release:** v2.1.2

## 1. Summary

PM Pilot is a project manager's workspace that covers the PM's own work from setup to close-out. It sits beside the team's work tool and reads from it. Nothing is written to Jira or Confluence until the PM approves it. AI is optional.

It ships as a Windows desktop app and as a team server, both from the same code.

## 2. Problem

- Status reporting is manual, slow and inconsistent between audiences.
- Charter, scope, risks, decisions and reports live in separate files and drift apart.
- Work tools track tasks but leave much of the PM's own work to documents and spreadsheets.
- AI drafts can state things the source never said, which a PM cannot put in front of a sponsor.

## 3. Users

| User | Needs | Access |
| --- | --- | --- |
| Project manager (primary) | Set up, plan, run, report and close projects | Read and edit |
| Management | See health across projects | Read only by default |
| Admin | Manage accounts and the audit log | Administration |

Team members and other people are not users. They cannot sign in.

## 4. Goals and non-goals

**Goals**

1. One place for the PM's work across the project lifecycle.
2. Imported documents keep their wording, and nothing is invented.
3. The PM stays in control of everything that leaves the tool.
4. Fully usable with AI turned off.
5. A company can host it and connect its own services.
6. Free and open source (MIT).

**Non-goals**

- Replacing Jira or any other work tool.
- Kanban boards or task lists.
- Editing other people's tasks without the PM's approval.
- Sending email. PM Pilot creates drafts only.
- A hosted service run by this project.

## 5. Product principles

1. **Never guess commitments.** Budget, sponsor, people, deadlines, scope, success criteria, risk ratings, decisions and sign-off status come from the source or from the PM.
2. **Source text is kept as written.**
3. **Suggestions are labelled** and join a log only when the PM accepts them.
4. **Charter reading is done by code.** AI fills gaps only when the PM asks.
5. **Everyday actions everywhere:** preview, edit before sending, delete, clear and undo.

## 6. Requirements

"Built" means the feature is in the current release. It does not mean every input has been tested.

| ID | Area | Requirement | Status |
| --- | --- | --- | --- |
| R1 | Setup | Create a project from a wizard or an uploaded charter, including scans and photos | Built |
| R2 | Charter | Show the charter in sections and export it from several templates | Built |
| R3 | Scope | Scope statement and requirements traceability matrix (RTM) | Built |
| R4 | Planning | WBS, schedule and network diagram | Built |
| R5 | Work checks | Rule matrix that checks work items for risk | Built |
| R6 | Risks and decisions | Logs, heat map and AI risk scan, with PM acceptance | Built |
| R7 | Meetings | Meeting intake and agenda builder | Built |
| R8 | Reports | Drafts for different audiences, fact-checked and approved before publishing | Built |
| R9 | Team | Team list, RACI and leave cover | Built |
| R10 | Control | Gate reviews and change requests | Built |
| R11 | Close-out | Closure report and checks | Built |
| R12 | Portfolio | Multi-project view for management | Built |
| R13 | Connections | Jira (read, and approved writes), Confluence (approved publishing), Asana (read only) | Built |
| R14 | Connections | monday.com, ClickUp and Azure DevOps | Planned |
| R15 | Access | Local accounts, OpenID Connect company sign-in, roles and per-project membership | Built |
| R16 | AI | Optional AI, with the option to hide names and emails | Built |
| R17 | AI | One-click ChatGPT and Microsoft sign-in | Browser side built, server not built |
| R18 | Jira | Per-user Jira sign-in | Planned |

## 7. Key flows and acceptance criteria

**Import a charter**
- Every imported value shows where it came from.
- A value the document does not contain is left empty or marked for the PM.
- Reading works with AI off.

**Publish to Jira or Confluence**
- The PM presses approve, publish or push.
- The server accepts the write only with a one-time approval matching that exact content.
- The action is written to the audit log.

**Produce a status report**
- Facts are extracted, a draft is written and the draft is fact-checked.
- Nothing is published until the PM approves it.

## 8. Non-functional requirements

- **Platform:** Windows 10 and 11 desktop (Tauri, WebView2). Team server written in Rust.
- **Security:** scrypt password hashes, signed expiring sessions, rate-limited sign-in, append-only audit log, Content Security Policy. See [SECURITY.md](../SECURITY.md).
- **Privacy:** nothing goes to an AI provider that has not been connected. See [data.md](data.md).
- **Storage:** SQLite, suited to a team.
- **Updates:** signed, from GitHub Releases, and the app asks before installing.

## 9. Success measures (proposed, not yet measured)

| Measure | Proposed target |
| --- | --- |
| Time to produce a status report | Under 15 minutes, including review |
| Charter values that were invented | Zero |
| Charter values placed correctly on unseen layouts | 90% or more |
| Writes to Jira or Confluence without approval | Zero |

## 10. Known limits and risks

| Limit or risk | Effect | Response |
| --- | --- | --- |
| Charter reading fails on some layouts | Wrong or missing sections | Rebuild the reading engine |
| The app page is one large built file | Changes can break other features | Split into modules |
| Installer is not code-signed | Windows shows "unknown publisher" | Add a certificate |
| Desktop app tested for Windows only | No Mac or Linux support | Out of scope for now |
| Team updates arrive by polling | Changes appear a few seconds late | Accept for now |

## 11. Roadmap

**Next**
- Rebuild the charter reading engine around one charter record, with a validation step.
- Split the app page into modules.
- Name a private security contact.

**Later**
- monday.com, ClickUp and Azure DevOps connectors.
- Per-user Jira sign-in.
- Company server for one-click AI sign-in.
- Calendar connection and task reassignment from Home.
- New WBS method with templates and baseline.

## 12. Open questions

1. Which success measures and targets should be adopted?
2. Who outside the project will test it before wider use?
3. When is a code-signing certificate worth buying?
