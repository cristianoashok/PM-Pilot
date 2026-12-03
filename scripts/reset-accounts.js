#!/usr/bin/env node
'use strict';
/* Removes every account (and the project memberships that pointed at them) from a PM Pilot data folder, so the next start
   creates only the ready-made Test and demo account. Project documents are NOT touched.
   Usage: node scripts/reset-accounts.js <data folder> [--yes]   (stop PM Pilot first) */
const fs = require('fs'), path = require('path');
const dir = process.argv[2], yes = process.argv.includes('--yes');
if (!dir) { console.error('Usage: node scripts/reset-accounts.js <data folder> [--yes]'); process.exit(1); }
const uf = path.join(dir, 'users.json'), af = path.join(dir, 'access.json');
let users = {}; try { users = JSON.parse(fs.readFileSync(uf, 'utf8')); } catch (e) { /* none */ }
const names = Object.keys(users);
console.log(names.length ? 'Accounts that will be removed: ' + names.join(', ') : 'No accounts found in ' + dir);
if (!yes) { console.log(names.length ? 'Run again with --yes to remove them.' : ''); process.exit(0); }
if (fs.existsSync(uf)) fs.renameSync(uf, uf + '.removed-' + Date.now());
if (fs.existsSync(af)) fs.renameSync(af, af + '.removed-' + Date.now());
console.log('Done. The old files were kept next to the originals with a .removed- suffix; delete them when you are sure. Start PM Pilot to get the Test and demo account.');
