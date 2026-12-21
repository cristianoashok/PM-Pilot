'use strict';
/* Writes the sign-in, setup, People and Audit pages from server/lib/pages.js into server-rs/pages/,
   so the Rust server serves exactly the same HTML. Run after changing pages.js:  node server-rs/tools/export-pages.js
   (When the Node server is removed, these files become the source.) */
const fs = require('fs'), path = require('path');
const pages = require('../../server/lib/pages');
const out = path.join(__dirname, '..', 'pages');
fs.writeFileSync(path.join(out, 'login.html'), pages.login());
fs.writeFileSync(path.join(out, 'setup.html'), pages.setup());
fs.writeFileSync(path.join(out, 'users.html'), pages.users());
fs.writeFileSync(path.join(out, 'audit.html'), pages.audit());
/* No access: the message changes, so it is written with a marker the Rust server fills in */
fs.writeFileSync(path.join(out, 'no-access.html'), pages.noAccess('', '\u0001MSG\u0001'));
console.log('pages written to', out);
