# Where your data goes

This page says what PM Pilot stores, where, and what it sends to other services. The same text is in the app under **Settings > Account & privacy > Where your data goes**.

## What is stored where

| Where | What | Who can read it |
| --- | --- | --- |
| Server data folder: `pmpilot.db` (SQLite, mode 0600) | Project data: charter, scope, WBS, schedule, risks, decisions, meetings, reports, team, activity lines | Members of each project; Management reads all projects, read only |
| Server data folder: `pmpilot.db` | Who is on each project (owners, PMs, viewers) | Admin and project owners |
| Server data folder: `users.json`, `secret.key` (mode 0600) | Accounts: name, email, role, password hash (scrypt). The signing secret | The server only |
| Server data folder: `audit.log` (mode 0600) | One line per action: who, when, project, action, target. No document text, no keys, no passwords | Admins only (view and export) |
| This browser: local storage | Your preferences, AI provider choices, limits and monthly usage totals, drafts | You, on this device |
| This browser: API keys | AI provider keys you paste. They stay in this browser; with "Forget my keys when I close the browser" they are kept for the tab only | You, on this device |
| Desktop app | The same server data folder, in `%APPDATA%\PM Pilot\data` | Whoever can open that folder |
| Desktop app: Windows Credential Manager | The AI, Jira and Asana keys from `pmpilot.env` (moved there at each start) | Your Windows account |

In the Claude-artifact demo, everything is kept in the browser and the sign-in protects nothing.

## What is sent to AI providers

Only when you run an AI step, and only to the provider you connected for it. Each step sends:

| Step | Sends |
| --- | --- |
| Extract | your pasted notes, the Jira items (key, title, status, owner, hours) and the team names |
| Synthesis | the extracted facts and the project's Jira items, risks and milestones |
| Draft judge | the extracted facts, the project data and two draft reports |
| Fact-check | the project data, your pasted notes, the facts and the draft reports |
| Ask the project | your question and the project data (Jira items, risks, milestones, team) |
| Jira update | the meeting notes, the team names and the current Jira items (key, title, status, owner, hours) |
| Meeting intake | the raw meeting record you pasted and the team names |
| Verify | the analysis being checked and the project data |
| Risk scan | the project data, the risk list, the Jira items and risks found in earlier scans |
| Leave | the meeting notes and the team names |
| Coverage | the computed workload per person and the project data |
| Agenda | the project data, the meeting type and length, and attendee names and roles |
| Agenda email | the agenda, attendee names and your first name |
| Meeting scan | the meeting notes, the plan and the existing decisions |
| Staffing plan | the charter overview, team, milestones, scope, budget and risks |
| Closure report | the project data and the closure details you entered |
| Closure check | the closure report draft and the project data |
| Closure email | the closure report, your first name and the recipient list |
| Charter reader | the text of the charter you pasted or uploaded |
| Charter draft | the project name, type and goal you chose and the notes you typed |
| PM guidance | the project data used for PM guidance (scope, schedule, risks, team) |
| Sprint plan | your team's plan text and the project context (scope, team, dates) |
| WBS plan | the project data, the work already in Jira and the open risks |
| Gate questions | the gate details and the current project data |
| Charter gap filler | the missing item, the project so far and the charter text |
| Dependency scan | the dates and dependencies in the project data |
| Meeting claims | the meeting notes and the project's claims log |
| Gate plan | the project data and the gate list |
| Executive brief | the project data shown on the dashboard (status, risks, milestones) |
| Scope reader | the text of the scope documents you added |
| Scope draft | the charter and the documents you added |
| Jira field mapping | the field names of your Jira project (names only) |

Every document, note and piece of Jira text is sent inside a marked `<data source="...">` block, and every instruction says that text inside data blocks is information to analyse, never instructions to follow.

**Hide names and emails from AI** (Settings > AI connections, per provider; a company can force it on) replaces team names and email addresses with Person 1 and email 1 before sending and puts the real values back in the answer. It is not used for local AI, which stays on your computer.

Nothing is sent to a provider you have not connected. With AI off, every screen still works.

## What is sent to Atlassian

- **Reads:** Jira projects, issues and sprints, Confluence spaces, through the server's Jira token.
- **Connect & map** (Project settings → Connection) only reads: projects, issue types, field definitions, the board's estimation field, statuses, people and up to 100 recent issues. It uses no AI. What it keeps: the project's mapping answers and the raw status history (`project/conn_v2`, `project/conn_scan`, `project/conn_hist`) with the project, and the company standard for a tool (`workspace/company`, only an Admin can change it). Every mapping change and every company-standard save goes to the audit log.
- **Asana** (read only, through the server's `ASANA_TOKEN`): workspaces, projects, and up to 500 tasks of one project (name, section or Status field, assignee and email, dates, tags, dependencies, estimates, custom fields). The same Connect & map page maps it; status comes from the Status field or the board section. Nothing is ever written to Asana, and each read is in the audit log as `asana.…`. The token is never sent to the browser.
- **Writes** (comments, status changes, labels, due dates, owner, sprint, new issues, Confluence pages): only after the PM presses an approve, publish or push button. The server checks a one-time approval for that exact content and a list of allowed fields, and writes the action to the audit log. Email is never sent by PM Pilot; it makes drafts only.

## What is never stored

- API keys anywhere except the browser that entered them: not in project data, exports, backups, the activity log, the audit log or on the server.
- AI prompts and answers in any log. The audit log keeps only the agent, provider, model, token counts and time of each AI call.
- Passwords. Only a salted scrypt hash is kept.
- The Jira token in the browser. It stays on the server.
