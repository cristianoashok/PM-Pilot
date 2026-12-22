/* PM Pilot desktop bridge. Runs in the window before the page.
   It gives the page the same small window.pmpDesktop object the Electron build had
   (top bar colours, zoom, moving the window) and draws the minimise, maximise and close
   buttons in the page's 40px top bar, because the window has no native frame. */
(function () {
  if (window.pmpDesktop) return;
  var ZOOM = Number("__PMP_ZOOM__") || 0.9;
  var BTN_W = 46, BAR_H = 40, BTNS = 3;
  var T = function () { return window.__TAURI__; };
  var win = function () { var t = T(); return t && t.window && t.window.getCurrentWindow ? t.window.getCurrentWindow() : null; };
  var invoke = function (cmd, args) { var t = T(); return t && t.core ? t.core.invoke(cmd, args || {}) : Promise.reject(new Error("no window bridge")); };
  var colors = { bg: "#111113", fg: "#8b8b94" };
  /* page errors go to page.log in the PM Pilot folder */
  var logged = 0;
  function report(t) { if (logged++ > 50) return; try { invoke("pmp_log", { text: String(t).slice(0, 2000) }).catch(function () {}); } catch (e) {} }
  addEventListener("error", function (e) { report("error: " + (e.message || e) + " @ " + (e.filename || "") + ":" + (e.lineno || "")); });
  addEventListener("unhandledrejection", function (e) { var r = e.reason; report("unhandled: " + (r && (r.stack || r.message) || r)); });

  /* the page asks where the window buttons are (the same browser API Electron's frame offered), and leaves room for them */
  var overlay = {
    visible: true,
    getTitlebarAreaRect: function () { var w = Math.max(0, innerWidth - BTN_W * BTNS); return { x: 0, y: 0, width: w, height: BAR_H, top: 0, left: 0, right: w, bottom: BAR_H }; },
    addEventListener: function () {}, removeEventListener: function () {}
  };
  try { Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: function () { return overlay; } }); } catch (e) { /* the page then uses its full width */ }

  var ICONS = {
    min: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" stroke-width="1"/></svg>',
    max: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1"/></svg>',
    restore: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor"/><path d="M2.5 2.5v-2h7v7h-2" fill="none" stroke="currentColor"/></svg>',
    close: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" stroke-width="1"/></svg>'
  };
  var box = null;
  function paint() {
    if (!box) return;
    var z = 1; try { z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1; } catch (e) {}
    box.style.zoom = String(1 / z);
    box.style.setProperty("--pmpw-bg", colors.bg); box.style.setProperty("--pmpw-fg", colors.fg);
  }
  function mount() {
    if (box || !document.documentElement) return;
    var css = document.createElement("style");
    css.textContent =
      "#pmpWinBtns{position:fixed;top:0;right:0;height:" + BAR_H + "px;display:flex;z-index:2147483646;background:var(--pmpw-bg);-webkit-user-select:none;user-select:none}" +
      "#pmpWinBtns button{all:unset;box-sizing:border-box;width:" + BTN_W + "px;height:" + BAR_H + "px;display:flex;align-items:center;justify-content:center;color:var(--pmpw-fg);cursor:default}" +
      "#pmpWinBtns button:hover{background:rgba(128,128,128,.18)}#pmpWinBtns button:active{background:rgba(128,128,128,.28)}" +
      "#pmpWinBtns button.cl:hover{background:#c42b1c;color:#fff}#pmpWinBtns button.cl:active{background:#b22a1b;color:#fff}" +
      "#pmpWinBtns button:focus-visible{outline:2px solid #f26b2a;outline-offset:-2px}";
    document.documentElement.appendChild(css);
    box = document.createElement("div"); box.id = "pmpWinBtns"; box.setAttribute("role", "group"); box.setAttribute("aria-label", "Window");
    box.innerHTML = '<button type="button" class="mn" aria-label="Minimise" title="Minimise">' + ICONS.min + '</button>' +
      '<button type="button" class="mx" aria-label="Maximise" title="Maximise">' + ICONS.max + '</button>' +
      '<button type="button" class="cl" aria-label="Close" title="Close">' + ICONS.close + '</button>';
    document.documentElement.appendChild(box);
    box.querySelector(".mn").onclick = function () { var w = win(); if (w) w.minimize(); };
    box.querySelector(".mx").onclick = function () { var w = win(); if (w) w.toggleMaximize(); };
    box.querySelector(".cl").onclick = function () { var w = win(); if (w) w.close(); };
    var w = win();
    if (w && w.onResized) w.onResized(function () { w.isMaximized().then(function (m) { var b = box.querySelector(".mx"); b.innerHTML = m ? ICONS.restore : ICONS.max; b.setAttribute("aria-label", m ? "Restore" : "Maximise"); b.title = m ? "Restore" : "Maximise"; }); });
    paint();
    new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();

  /* Download buttons: the page makes the file and clicks a download link. The window's browser would put it in a
     download list this window doesn't show, so the file is handed to the app, which asks where to save it. */
  function nameOf(a) { var n = a.getAttribute("download"); if (n) return n; try { return decodeURIComponent(new URL(a.href).pathname.split("/").pop()) || "download"; } catch (e) { return "download"; } }
  function save(href, name) {
    return fetch(href, { credentials: "same-origin" }).then(function (r) { if (!r.ok) throw new Error("the file could not be made (" + r.status + ")"); return r.blob(); })
      .then(function (b) { return new Promise(function (ok, no) { var f = new FileReader(); f.onload = function () { ok(String(f.result).split(",")[1] || ""); }; f.onerror = function () { no(f.error); }; f.readAsDataURL(b); }); })
      .then(function (data) { return invoke("pmp_save", { name: name, data: data }); })
      .catch(function (e) { report("save: " + (e && e.message || e)); alert("PM Pilot could not save the file: " + (e && e.message || e)); });
  }
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest && e.target.closest("a[download]"); if (!a || !a.href) return;
    var href = a.href, own = /^(blob|data):/i.test(href) || (/^https?:/i.test(href) && !isOut(href)); if (!own) return;
    e.preventDefault(); save(href, nameOf(a));
  }, true);

  /* links to other sites open in the normal browser; PM Pilot pages stay in the window */
  function openOut(url) { invoke("plugin:opener|open_url", { url: String(url) }).catch(function () {}); }
  function isOut(url) { try { return new URL(url, location.href).origin !== location.origin; } catch (e) { return false; } }
  var _open = window.open;
  window.open = function (url) { if (url && /^https?:/i.test(new URL(url, location.href).href) && isOut(url)) { openOut(new URL(url, location.href).href); return null; } return _open.apply(window, arguments); };
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest && e.target.closest("a[href]"); if (!a || a.hasAttribute("download")) return;
    var href = a.href; if (!/^https?:/i.test(href)) return;
    if (isOut(href)) { e.preventDefault(); openOut(href); }
  }, true);

  /* the shortcuts people expect: zoom, full screen, reload */
  document.addEventListener("keydown", function (e) {
    var k = String(e.key || "").toLowerCase(), c = e.ctrlKey || e.metaKey;
    if (k === "f11") { e.preventDefault(); var w = win(); if (w) w.isFullscreen().then(function (f) { w.setFullscreen(!f); }); }
    else if ((c && k === "r") || k === "f5") { e.preventDefault(); location.reload(); }
    else if (c && (k === "=" || k === "+")) { e.preventDefault(); zoomBy(0.1); }
    else if (c && (k === "-" || k === "_")) { e.preventDefault(); zoomBy(-0.1); }
    else if (c && k === "0") { e.preventDefault(); zoomBy(0); }
  }, true);
  function zoomBy(d) { invoke("pmp_zoom", { delta: d }).then(function (z) { ZOOM = Number(z) || ZOOM; setTimeout(function () { try { dispatchEvent(new Event("resize")); } catch (e) {} }, 50); }).catch(function () {}); }

  window.pmpDesktop = Object.freeze({
    setTitleBar: function (bg, fg) { if (/^#[0-9a-f]{6}$/i.test(bg) && /^#[0-9a-f]{6}$/i.test(fg)) { colors = { bg: bg, fg: fg }; paint(); } },
    zoom: function () { return ZOOM; },
    drag: function (kind) { var w = win(); if (!w) return; if (kind === "start") w.startDragging(); else if (kind === "toggle") w.toggleMaximize(); }
  });
})();
