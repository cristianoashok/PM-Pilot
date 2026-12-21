<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="app/icons/pm-pilot-logo-dark-bg.svg">
    <img src="app/icons/pm-pilot-logo-light-bg.svg" alt="PM Pilot" width="320">
  </picture>
</p>

# PM Pilot

A project manager's workspace: setup, scope & RTM, WBS and schedule, status reports, risks, decisions, team and close-out. It reads Jira, and nothing is written to Jira or Confluence until the PM approves it.

PM Pilot runs two ways from the same code:

- **Desktop app** (Windows): everything runs on your computer, in one small program.
- **Team server**: the same server, run for your team to sign in to (`pm-pilot-server`, written in Rust).

## What it looks like

Projects Sample picture.

![Home: progress, next milestone, delivery health, budget and top risks](docs/screenshots/home.png)

| **Project setup** | **Sign in** |
|---|---|
| <img width="1496" height="837" alt="06-new-project-setup" src="https://github.com/user-attachments/assets/ca947884-5b16-436f-a201-3afe985fb3bb" /> | <img width="1496" height="1069" alt="10-sign-in" src="https://github.com/user-attachments/assets/71b08e64-853a-414c-9975-350561f2a66d" /> |
| Charter import: every value shows where it came from | The charter |
| ![Charter review](docs/screenshots/charter-review.png) | ![Charter page](docs/screenshots/charter-page.png) |
| **Portfolio** | **RACI** |
| <img width="1496" height="1684" alt="02-portfolio" src="https://github.com/user-attachments/assets/7ce3e4bd-9f1c-4473-9a1a-a5ebb850fb68" /> | <img width="1496" height="1342" alt="07-team-raci" src="https://github.com/user-attachments/assets/0d52fb4b-28dc-4d45-8285-998f0b08d851" /> |
| **Status report draft, fact-checked, waiting for approval** | **Risk log with heat map** |
| ![Status report](docs/screenshots/status-report.png) | ![Risk log](docs/screenshots/risk-log.png) |


## Who can use it

Only project managers and management can open PM Pilot. Everyone else is turned away at sign-in.

| Role | Can do |
| --- | --- |
| Project manager | Read and edit everything, and add or remove people (local sign-in) |
| Management | Read everything. Set `MANAGEMENT_CAN_WRITE=1` to allow edits |
| Anyone else | No access |

## First sign-in and the Test and demo account

A fresh install (web server or desktop app) creates one ready-made account, **Test and demo** (an Admin with no projects, so you can create new ones). The password is not in this repository, only its hash. Change it after the first sign-in (File > People with access) or delete the account once you have your own. Set `PMP_NO_SEED=1` to skip it. You stay signed in for 14 days (`SESSION_HOURS=336`).

To clear old accounts from an existing data folder (stop PM Pilot first): `pm-pilot-server --reset-accounts <data folder>` lists them; add `--yes` to remove them and every project membership (copies are kept with a `.removed-` suffix). Project documents are not touched.

## Run the team server

You need [Rust](https://rustup.rs) to build it; Node is only used for the tests and the build tools.

```
npm run app:copy -- path/to/pm-pilot-v2.html   # first time, or after rebuilding the app
cp .env.example .env                            # optional settings
npm start                                       # builds and starts it: http://localhost:3000
```

`npm start` builds `server-rs/target/release/pm-pilot-server`. On a server, copy that one program with the `app/` and `shim/` folders, and set `PMP_ROOT` to the folder that holds them.

The first visit asks you to create the first account. That account is a project manager and adds everyone else at `/users`.

For a team, put it behind HTTPS (a reverse proxy such as Caddy or nginx), set `BASE_URL=https://...` and `HOST=0.0.0.0`. Back up the `DATA_DIR` folder.

### Company sign-in (OpenID Connect)

Set `AUTH_MODE=oidc`, `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`, and register `https://your-host/auth/callback` as the redirect address. Roles come from a claim in the ID token (`OIDC_ROLE_CLAIM`, default `roles`); values in `OIDC_PM_VALUES` make someone a project manager and values in `OIDC_MANAGEMENT_VALUES` make them management. Works with Entra ID, Okta, Keycloak, Google Workspace and other OIDC providers.

## Run or build the desktop app

The desktop app is one Windows program ([Tauri](https://tauri.app)): the window and the server run together. It uses the WebView2 that comes with Windows 10 and 11.

```
npm install
npm run tauri:dev        # open it while developing
npm run tauri:build      # the installer (build on Windows, or use the GitHub workflow)
```

Tagging a release (`v2.1.0`) runs `.github/workflows/build.yml`. It tests the code, then publishes a GitHub Release with:
- `PM-Pilot_<version>_x64-setup.exe`: an installer for the current user (no admin rights needed);
- `PM-Pilot_<version>_x64-portable.zip`: unzip anywhere and run `PM Pilot.exe`;
- `latest.json`: what installed copies check for updates.

**Updates.** A few seconds after it starts, the app checks GitHub Releases for a newer version. If there is one, it asks before installing. Updates are signed: the app only installs a file signed with the project's update key. The public half is in `src-tauri/tauri.conf.json`; the private half is the `TAURI_SIGNING_PRIVATE_KEY` secret in GitHub. Without that secret, releases still build but make no update files.

**Code signing.** The installer is not code-signed yet, so Windows SmartScreen shows "unknown publisher" the first time. To sign it, add a code-signing certificate as the `WINDOWS_CERTIFICATE` (the .pfx, base64) and `WINDOWS_CERTIFICATE_PASSWORD` secrets; the workflow then signs every build.

**Data and keys.** The desktop app keeps its data in `%APPDATA%\PM Pilot` (File > Open data folder). To turn on AI or Jira, create `pmpilot.env` in that folder using the same lines as `.env.example`. When the app starts, it moves `ANTHROPIC_API_KEY`, `JIRA_API_TOKEN` and `ASANA_TOKEN` into Windows Credential Manager and blanks them in the file, so keys are not left on disk as plain text. To change a key, type the new one into the file again. To remove one, delete `<NAME>.PM Pilot` under Windows Credentials in Credential Manager. To use a shared company server instead of local data, set `PMP_REMOTE_URL` to its address.

## AI and Jira

- **AI** is optional. Without `ANTHROPIC_API_KEY` every screen still works and AI buttons say AI is off. The key stays on the server and is never sent to the browser.
- **Connect & map**: one page, Project settings → Connection. It connects the work tool, maps statuses, fields, people and item types automatically (Certain, From your standard, Suggested, Needs you), and lets the PM fix anything before saving. Read only, no AI, no file uploads. Jira has an adapter; monday.com, Asana, ClickUp and Azure DevOps show "Needs your company's connector" until theirs exists.
- **Jira and Confluence Cloud**: set `JIRA_SITE`, `JIRA_EMAIL` and `JIRA_API_TOKEN`. Read-only users (management) cannot trigger any write.
- **Asana** (read only): set `ASANA_TOKEN` to a personal access token. Each project reads from Jira or Asana, not both. The server has no Asana write call at all.
  - **Use a dedicated service account for the Jira token**, not a person's account, and give it the least rights PM Pilot needs: browse the project, add comments, edit and transition issues, and create pages in one Confluence space. Per-user Jira sign-in is planned.
  - **Every write needs a one-time approval.** When the PM presses an approve, publish or push button, the app asks the server for a token tied to the session, the kind of action and the exact content. The server refuses any Jira, Confluence or email change without a matching unused token ("This action wasn't approved"), and only passes the fields PM Pilot manages (`editJiraIssue`: description, due date, labels, assignee, sprint, impediment flag and the project's mapped fields; `createJiraIssue`: only fields in Connection mapping and "Fill when pushing new work").

## Using your own backend

The app talks to the server only through `shim/door.js`, which provides four services: a document store, an AI call, Jira calls and file saving. To use your own database or services, change that file or the matching part of the server in `server-rs/src/` (`store.rs`, `ai.rs`, `jira.rs`). The app itself does not change.

## Layout

```
app/        the PM Pilot page (one built HTML file)
shim/       door.js: what the page uses to reach the server
server-rs/  the server (Rust): sign-in, roles, storage, AI, Jira, Asana, audit log
src-tauri/  the desktop app (Tauri): the window, the server inside it, keys and updates
tests/      npm test (builds of server-rs are tested through its HTTP addresses)
```

## Security notes

Passwords are hashed with scrypt. Sessions are signed, expire, and are re-checked against the current role on every request. Sign-in attempts are rate limited. Writes from other websites are refused. The page loads fonts and PDF/Excel libraries from public CDNs; for a locked-down network, host those files yourself and change the addresses in the page.

## Security

PM Pilot is **secure by default; the company secures its own hosting.** It does the application side, and the company that runs it does the rest. Report problems privately: see [SECURITY.md](SECURITY.md). Where data is stored and sent: [docs/data.md](docs/data.md).

| | PM Pilot provides | The company provides |
| --- | --- | --- |
| Sign-in | One server sign-in (local accounts with scrypt, or company login with nonce, verified email and 1-hour sessions) | Its identity provider and MFA |
| Access | Roles (Admin, PM, Management view only) and per-project membership checked on every request | Deciding who gets which role and project |
| Approvals | One-time approval for every Jira, Confluence and email change, with field allow-lists | A dedicated, least-rights service account for the Jira token |
| Audit | Append-only audit log written by the server, Admin-only, tamper-evident | Keeping and reviewing the logs, backups of the data folder |
| Page safety | Escaping, safe links, a sanitizer for pasted HTML, a Content Security Policy (CSP), bundled libraries with hashes | Security testing of its own setup |
| Keys and AI | Keys stay in the browser; data fenced in prompts; optional hiding of names and emails; AI calls logged without content | AI provider contracts and data terms |
| Hosting | Files written with mode 0600 | Servers, HTTPS, firewall, disk encryption, backups, updates |

Dependencies are pinned to exact versions and Dependabot proposes updates weekly.

## Known limits

- The app page is still one large built file. Splitting it into modules is the next step before outside contributions.
- Storage is one SQLite file (`pmpilot.db`): fine for a team. For hundreds of users, replace `server-rs/src/store.rs` with a database server.
- Live updates between people poll every few seconds.
- The desktop app is built for Windows only. Tauri can build Mac and Linux versions too, but they are not tested.

MIT license.

## Company AI server contract (one-click sign-in)

PM Pilot's Settings > AI connections has a "Company setup" section and two one-click buttons (Sign in with ChatGPT, Sign in with Microsoft). The browser side is built. The server is **not built yet**: a company can build or host one that follows this contract. The server keeps the provider tokens; the browser only keeps a session cookie and the account name.

| Method and path | What it does |
| --- | --- |
| `GET /health` | Returns `{ "ok": true, "version": "1.0" }`. Used by "Test server". |
| `GET /auth/{provider}/start?origin=<page origin>` | Redirects to the provider sign-in. `provider` is `openai` (Sign in with ChatGPT) or `microsoft` (Entra, for Microsoft 365 Copilot Chat API and Azure OpenAI). |
| `GET /auth/{provider}/callback` | Finishes the sign-in, sets the session cookie, then posts `{ source: "pmpilot", provider, account, plan?, models? }` to `window.opener` (target origin = the `origin` parameter) and closes. On failure post `{ source: "pmpilot", provider, error }`. |
| `POST /ai/chat` | Body `{ provider, model, messages: [{role, content}], schema? }`. Returns `{ text, json?, usage: { input_tokens, output_tokens } }`. `provider` is `openai`, `azure` or `copilot`. |
| `GET /ai/models?provider=` | Returns `{ "models": ["..."] }` for the signed-in user. |
| `POST /auth/logout` | Body `{ provider }`. Forgets that user's tokens. |

Requirements: cookies are `HttpOnly`, `Secure`, `SameSite=None` when the page and server differ. Answer CORS with the exact page origin (not `*`) and `Access-Control-Allow-Credentials: true`, because the browser calls with credentials.

Company setup fields (exportable as `company-ai.json`, never holds keys or tokens): server URL, OpenAI client ID, Entra tenant ID and client ID, allowed providers and models, company monthly spending limit (US$), and "Hide the API-key option for users".

Redirect addresses to register: `https://<server>/auth/openai/callback` and `https://<server>/auth/microsoft/callback`.
