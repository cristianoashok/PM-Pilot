'use strict';
/* No two layers (or two places in one layer) may define the same global function. The later one silently replaces the earlier, which is how cvTeam once replaced the person matching of the Connections screen. A layer that needs the old behaviour wraps it: const _f = f; f = function () { ... _f.apply(this, arguments) ... } */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'), path = require('path');
test('no two layers define the same global function', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8'), parts = html.split(/\/\*@@layer ([^*]+)\*\/\n/), where = new Map();
  assert.ok(parts.length > 100, 'the build marks each layer');
  const scan = (name, text) => { const re = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm; let m; while ((m = re.exec(text))) { const a = where.get(m[1]) || []; a.push(name); where.set(m[1], a); } };
  scan('base', parts[0]); for (let i = 1; i < parts.length; i += 2) scan(parts[i], parts[i + 1]);
  const dup = [...where].filter(([, v]) => v.length > 1).map(([k, v]) => k + ': ' + v.join(', '));
  assert.deepStrictEqual(dup, [], 'defined twice:\n' + dup.join('\n'));
});
