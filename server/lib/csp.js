'use strict';
/* Content Security Policy. The page may load code only from itself and from the inline scripts whose hash is listed here
   (the build writes the same hashes into a <meta> tag for the desktop app). No eval, no plugins, no framing. */
const crypto = require('crypto');
const AI_HOSTS = ['https://api.anthropic.com', 'https://api.openai.com', 'https://generativelanguage.googleapis.com', 'https://openrouter.ai'];
const LOCAL_AI = ['http://localhost:11434', 'http://127.0.0.1:11434', 'http://localhost:1234', 'http://127.0.0.1:1234'];
const hash = s => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";
function inlineScripts(html) { const out = []; const re = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi; let m; while ((m = re.exec(html))) if (m[1].trim()) out.push(m[1]); return out; }
function build(html, extraConnect, opts) {
  opts = opts || {};
  const scripts = inlineScripts(html).map(hash);
  const connect = ["'self'"].concat(AI_HOSTS, LOCAL_AI, String(extraConnect || '').split(/[\s,]+/).filter(Boolean));
  const d = [
    ["default-src", "'self'"],
    ["script-src", "'self' 'wasm-unsafe-eval' " + scripts.join(' ')],
    ["style-src", "'self' 'unsafe-inline'"],
    ["img-src", "'self' data: blob:"],
    ["font-src", "'self' data:"],
    ["connect-src", connect.join(' ')],
    ["worker-src", "'self' blob:"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"]
  ];
  if (!opts.meta) d.push(["frame-ancestors", "'none'"]); /* frame-ancestors is ignored in a <meta> tag */
  return d.map(x => x.join(' ')).join('; ');
}
module.exports = { build, inlineScripts, hash };
