# Security policy

## Reporting a vulnerability

Please report security problems **privately**. Do not open a public issue.

- On GitHub: open this repository's **Security** tab and choose **Report a vulnerability** (private vulnerability reporting).
- Private contact: to be added

Please include what you found, how to reproduce it, the version (shown in Settings > Account & privacy) and whether you used the server build, the desktop app or the demo page.

**What to expect:** we aim to acknowledge a report within **3 working days**, give an assessment within **10 working days**, and ship a fix for a confirmed high-severity problem within **30 days**. You will be told when it is fixed, and credited if you want to be.

Please do not test against a company's live server without its permission, and do not access, change or delete other people's data.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 2.x (current) | Yes: security fixes |
| 1.x and earlier | No |

Only the latest 2.x release gets fixes. Run the latest one.

## What PM Pilot protects, and what the company must protect

PM Pilot is **secure by default; the company secures its own hosting.** See the Security section of the [README](README.md) for the shared-responsibility table and [docs/data.md](docs/data.md) for where data goes.

## Out of scope

- The demo page in the Claude artifact: its sign-in is labelled "Demo sign-in, not secure" and protects nothing.
- Problems that need an attacker who already controls the server, the data folder or the signed-in person's computer.
- Missing hardening on a company's own hosting (HTTPS, firewall, backups, disk encryption, identity provider settings).
