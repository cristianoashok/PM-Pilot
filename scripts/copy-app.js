'use strict';
/* Copies the built PM Pilot page (a single HTML file) into app/index.html. Usage: node scripts/copy-app.js <path to pm-pilot-v2.html> */
const fs = require('fs'), path = require('path');
const src = process.argv[2]; if (!src || !fs.existsSync(src)) { console.error('Usage: node scripts/copy-app.js <built pm-pilot html file>'); process.exit(1); }
fs.mkdirSync(path.join(__dirname, '..', 'app'), { recursive: true }); fs.copyFileSync(src, path.join(__dirname, '..', 'app', 'index.html')); console.log('app/index.html updated');
