// HoldBay booking page. Plain JS, no framework: the page is small and this keeps it fast.
(function () {
  "use strict";
  var cfgEl = document.getElementById("hb-config");
  if (!cfgEl) return;
  var cfg = JSON.parse(cfgEl.textContent || "{}");
  var left = document.getElementById("hb-left");
  var leftStep = document.getElementById("hb-left-step");
  var right = document.getElementById("hb-right");
  var DAY = 86400000;
  var RESCHED = cfg.mode === "reschedule";

  // Focus rings are for keyboard use. A click or tap marks the page as "mouse" so a ring
  // never shows after one (the script moves focus after some clicks); Tab or an arrow key
  // marks it "key" again so keyboard users always see where they are.
  var root = document.documentElement;
  var NAV_KEYS = { Tab: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Home: 1, End: 1, PageUp: 1, PageDown: 1 };
  document.addEventListener("pointerdown", function () { root.setAttribute("data-input", "mouse"); }, true);
  document.addEventListener("keydown", function (e) { if (NAV_KEYS[e.key]) root.setAttribute("data-input", "key"); }, true);

  // ---------- time helpers ----------
  var fmtCache = {};
  function fmt(tz, opts) {
    var k = tz + JSON.stringify(opts);
    if (!fmtCache[k]) fmtCache[k] = new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: tz }, opts));
    return fmtCache[k];
  }
  function parts(ms, tz) {
    var o = {};
    fmt(tz, { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms))
      .forEach(function (p) { o[p.type] = p.value; });
    return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, min: +o.minute };
  }
  function dayKey(p) { return p.y + "-" + (p.m < 10 ? "0" : "") + p.m + "-" + (p.d < 10 ? "0" : "") + p.d; }
  function timeLabel(ms, tz) { return fmt(tz, { hour: "numeric", minute: "2-digit" }).format(ms); }
  function zoneAbbr(tz) {
    var p = fmt(tz, { timeZoneName: "short" }).formatToParts(new Date()).filter(function (x) { return x.type === "timeZoneName"; })[0];
    return p ? p.value : tz;
  }
  function city(tz) { var s = tz.split("/"); return s[s.length - 1].replace(/_/g, " "); }
  function zoneName(tz) { var a = zoneAbbr(tz), c = city(tz); return a === c ? c : c + " time (" + a + ")"; }
  var WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function weekdayOf(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
  function longDay(k) { var a = k.split("-").map(Number); return WD[weekdayOf(a[0], a[1], a[2])] + ", " + MONTHS[a[1] - 1] + " " + a[2]; }
  function shortDay(k) { var a = k.split("-").map(Number); return WD[weekdayOf(a[0], a[1], a[2])].slice(0, 3) + ", " + MONTHS[a[1] - 1].slice(0, 3) + " " + a[2]; }
  function rangeLabel(ms, tz) {
    var a = timeLabel(ms, tz), b = timeLabel(ms + cfg.durationMin * 60000, tz);
    if (a.slice(-2) === b.slice(-2)) a = a.slice(0, -3);
    return a + " to " + b;
  }

  // ---------- DOM helper ----------
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "on") Object.keys(v).forEach(function (ev) { el.addEventListener(ev, v[ev]); });
      else if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return el;
  }
  function svg(path) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("width", "16"); s.setAttribute("height", "16"); s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", path); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round");
    s.appendChild(p);
    return s;
  }
  function alertIcon() {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("width", "18"); s.setAttribute("height", "18"); s.setAttribute("viewBox", "0 0 18 18"); s.setAttribute("aria-hidden", "true");
    s.innerHTML = '<circle cx="9" cy="9" r="7" fill="none" stroke="#B42F2F" stroke-width="1.5"/><path d="M9 5v5" stroke="#B42F2F" stroke-width="1.5" stroke-linecap="round"/><circle cx="9" cy="12.6" r="1" fill="#B42F2F"/>';
    return s;
  }

  // ---------- time zones ----------
  var detected = "UTC";
  try { detected = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) {}
  var COMMON = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "America/Toronto", "America/Vancouver", "Europe/London", "Europe/Dublin", "Europe/Paris", "Europe/Berlin", "Australia/Sydney", "Australia/Melbourne", "Australia/Perth", "Pacific/Auckland", "Asia/Singapore", "Asia/Jakarta"];
  var zones = [];
  [RESCHED && cfg.current ? cfg.current.guestTz : null, detected, cfg.hostTz].concat(COMMON).forEach(function (z) {
    if (!z || zones.indexOf(z) >= 0) return;
    try { fmt(z, {}); zones.push(z); } catch (e) {}
  });

  // ---------- state ----------
  var now = Date.now();
  var st = {
    step: "pick",
    tz: RESCHED && cfg.current ? cfg.current.guestTz : detected,
    view: null,          // { y, m } month shown, in st.tz
    day: null,           // "YYYY-MM-DD" in st.tz
    slot: null,          // start ms
    cache: {},           // "y-m" -> { status, slots }
    banner: "",
    fail: "",
    busy: false,
    tried: false,
    name: "", email: "", note: "",
    fieldErr: {},
    done: null,
    autoAdvanced: false,
    shown: {}            // "y-m" -> true once its open days were drawn
  };
  var card = document.getElementById("hb-card");
  var wide = window.matchMedia("(min-width: 900px)");
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  var lastRightKey = "", lastLeftKey = "";
  var p0 = parts(now, st.tz);
  st.view = { y: p0.y, m: p0.m };
  var lastP = parts(now + cfg.maxDaysAhead * DAY, st.tz);
  function monthIdx(v) { return v.y * 12 + v.m - 1; }
  function minView() { var p = parts(Date.now(), st.tz); return { y: p.y, m: p.m }; }
  function maxView() { return { y: lastP.y, m: lastP.m }; }

  function monthKey(v) { return v.y + "-" + v.m; }
  function loadMonth(v, quiet) {
    var k = monthKey(v);
    var c = st.cache[k];
    if (c && (c.status === "ok" || c.status === "loading")) return;
    var tz = st.tz;
    st.cache[k] = { status: "loading", slots: [] };
    var from = Date.UTC(v.y, v.m - 1, 1) - 2 * DAY;
    var to = Date.UTC(v.y, v.m, 1) + 2 * DAY;
    var url = "/api/slots?event=" + encodeURIComponent(cfg.event) + "&from=" + from + "&to=" + to + (cfg.token ? "&token=" + encodeURIComponent(cfg.token) : "");
    fetch(url, { headers: { Accept: "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(function (j) { if (tz !== st.tz) return; st.cache[k] = { status: "ok", slots: j.slots || [] }; settled(k); })
      .catch(function () { if (tz !== st.tz) return; if (quiet) { delete st.cache[k]; return; } st.cache[k] = { status: "error", slots: [] }; settled(k); });
    if (!quiet) render();
  }
  // Draw only when the month that came back is the one on screen. Then fetch the next month
  // quietly, so "Next month" opens with its times already there.
  function settled(k) {
    if (k !== monthKey(st.view)) return;
    render();
    var i = monthIdx(st.view) + 1;
    if (i <= monthIdx(maxView())) loadMonth({ y: Math.floor(i / 12), m: (i % 12) + 1 }, true);
  }

  function byDay(slots) {
    var map = {};
    slots.forEach(function (ms) {
      var k = dayKey(parts(ms, st.tz));
      (map[k] = map[k] || []).push(ms);
    });
    return map;
  }

  function currentMonth() {
    var c = st.cache[monthKey(st.view)];
    if (!c) return { status: "loading", days: {} };
    var all = byDay(c.slots);
    var prefix = st.view.y + "-" + (st.view.m < 10 ? "0" : "") + st.view.m + "-";
    var days = {};
    Object.keys(all).forEach(function (k) { if (k.indexOf(prefix) === 0) days[k] = all[k]; });
    return { status: c.status, days: days };
  }

  function go(v) {
    if (monthIdx(v) < monthIdx(minView()) || monthIdx(v) > monthIdx(maxView())) return;
    st.view = v; st.day = null; st.slot = null; st.banner = "";
    loadMonth(v);
    render();
  }
  function shift(n) { var i = monthIdx(st.view) + n; go({ y: Math.floor(i / 12), m: (i % 12) + 1 }); }

  // ---------- render: left pane ----------
  function renderLeft(month) {
    leftStep.textContent = "";
    left.classList.toggle("compact", st.step !== "pick");
    if (st.step === "pick") {
      var title = MONTHS[st.view.m - 1] + " " + st.view.y;
      var prevOff = monthIdx(st.view) <= monthIdx(minView());
      var nextOff = monthIdx(st.view) >= monthIdx(maxView());
      var loading = month.status !== "ok";
      var mk = monthKey(st.view);
      // Fade the open days in only when this month was on screen while its times loaded.
      var reveal = !loading && st.shown[mk] === "waited";
      if (loading) { if (!st.shown[mk]) st.shown[mk] = "waited"; } else st.shown[mk] = true;
      var grid = h("div", { class: "cal-grid" + (month.status === "loading" ? " wait" : "") + (reveal ? " reveal" : "") });
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach(function (w) { grid.appendChild(h("div", { class: "cal-wd", "aria-hidden": "true", text: w })); });
      var lead = weekdayOf(st.view.y, st.view.m, 1);
      for (var i = 0; i < lead; i++) grid.appendChild(h("span", { class: "day blank", "aria-hidden": "true" }));
      var dim = new Date(Date.UTC(st.view.y, st.view.m, 0)).getUTCDate();
      for (var d = 1; d <= dim; d++) {
        (function (d) {
          var k = st.view.y + "-" + (st.view.m < 10 ? "0" : "") + st.view.m + "-" + (d < 10 ? "0" : "") + d;
          var open = !!month.days[k];
          var sel = k === st.day;
          grid.appendChild(h("button", {
            type: "button",
            class: "day" + (open ? " open" : "") + (sel ? " sel" : ""),
            disabled: loading || !open,
            "aria-pressed": sel ? "true" : "false",
            "aria-label": longDay(k) + (loading ? "" : open ? ", open times" : ", no open times"),
            text: String(d),
            on: { click: function () { st.day = k; st.slot = null; st.banner = ""; render(); focusRight(); } }
          }));
        })(d);
      }
      // Always six rows, so the calendar (and the card) keeps one height from month to month.
      for (var t = lead + dim; t < 42; t++) grid.appendChild(h("span", { class: "day blank", "aria-hidden": "true" }));
      leftStep.appendChild(h("div", { class: "cal" }, [
        h("div", { class: "cal-head" }, [
          h("h2", { class: "h3", text: title, "aria-live": "polite" }),
          h("div", { class: "cal-nav" }, [
            h("button", { type: "button", class: "icon-btn", "aria-label": "Previous month", disabled: prevOff, on: { click: function () { shift(-1); } } }, [svg("M10 3 5 8l5 5")]),
            h("button", { type: "button", class: "icon-btn", "aria-label": "Next month", disabled: nextOff, on: { click: function () { shift(1); } } }, [svg("m6 3 5 5-5 5")])
          ])
        ]),
        grid,
        h("p", { class: "cal-note", text: "Shaded days have open times." })
      ]));
    } else if (st.step === "details") {
      leftStep.appendChild(h("div", { class: "chosen" }, [
        h("span", { class: "chosen-label", text: "Your time" }),
        h("div", { class: "state" }, [
          h("span", { class: "chosen-day", text: longDay(st.day) }),
          h("span", { class: "chosen-time", text: rangeLabel(st.slot, st.tz) }),
          h("span", { class: "muted-dk", text: zoneName(st.tz) })
        ]),
        h("button", { type: "button", class: "btn-line-dk", text: "Change time", on: { click: function () { st.step = "pick"; st.fail = ""; render(); focusRight(); } } })
      ]));
    }
  }

  // ---------- render: right pane ----------
  function heading(text) { return h("h2", { class: "h2", tabindex: "-1", id: "hb-step-title", text: text }); }

  // ---------- skeleton ----------
  // Same boxes, same sizes as the real thing, so nothing moves when the times arrive.
  // The server draws an identical first frame (src/views/booking.tsx).
  function sk(cls, tag) { return h(tag || "span", { class: "sk " + cls, "aria-hidden": "true" }); }
  function skSlots() {
    var wrap = h("div", { class: "slots", "aria-hidden": "true" });
    [3, 6].forEach(function (n) {
      var grid = h("div", { class: "slot-grid" });
      for (var i = 0; i < n; i++) grid.appendChild(sk("sk-slot"));
      wrap.appendChild(h("div", { class: "slot-group" }, [h("div", { class: "slot-group-head" }, [sk("sk-gh"), sk("sk-gh sk-gh-r")]), grid]));
    });
    return wrap;
  }
  function focusRight() {
    setTimeout(function () {
      var t = document.getElementById("hb-step-title");
      if (!t) return;
      t.focus({ preventScroll: true });
      // On a phone the times sit under the calendar, so bring them up.
      if (window.matchMedia("(max-width: 600px)").matches) t.scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : "smooth" });
    }, 0);
  }

  // ---------- time zone picker ----------
  // A button opens a dialog with a search box and a list. On desktop the dialog sits under the
  // button like a dropdown; on a phone CSS turns it into a bottom sheet. A modal <dialog> gives
  // Escape, a focus trap and an inert page for free.
  var ALL_ZONES = (function () {
    var list = [];
    try { list = Intl.supportedValuesOf("timeZone"); } catch (e) {}
    var out = [];
    list.forEach(function (z) { if (zones.indexOf(z) < 0 && z.indexOf("/") > 0 && z.indexOf("Etc/") !== 0) out.push(z); });
    return out;
  })();
  function zoneLabel(z) { var a = zoneAbbr(z), c = city(z); return a === c ? c : c + " (" + a + ")"; }
  function isPhone() { return window.matchMedia("(max-width: 600px)").matches; }

  function setTz(z) {
    if (z === st.tz) return;
    st.tz = z;
    var p = parts(Date.now(), st.tz);
    var today = dayKey(p);
    lastP = parts(Date.now() + cfg.maxDaysAhead * DAY, st.tz);
    st.cache = {};
    // Keep the day the guest picked; only its times change with the zone. A day that is now
    // in the past or beyond the booking window falls back to this month.
    var keep = st.day && st.day >= today && st.day <= dayKey(lastP) ? st.day : null;
    if (keep) {
      var a = keep.split("-").map(Number);
      st.view = { y: a[0], m: a[1] };
      // The chosen time stays only if it still falls on that day in the new zone.
      if (st.slot && dayKey(parts(st.slot, st.tz)) !== keep) st.slot = null;
      st.autoAdvanced = true;
    } else {
      st.view = { y: p.y, m: p.m }; st.slot = null; st.autoAdvanced = false;
    }
    st.day = keep;
    loadMonth(st.view); render();
  }

  var picker = null;
  function buildPicker() {
    var dlg = h("dialog", { class: "tz-pop", id: "hb-tz-dialog", "aria-labelledby": "hb-tz-title" });
    var input = h("input", { type: "text", id: "hb-tz-search", autocomplete: "off", spellcheck: "false", placeholder: "Search a city or region",
      role: "combobox", "aria-expanded": "true", "aria-controls": "hb-tz-list", "aria-autocomplete": "list", "aria-label": "Search time zones" });
    var list = h("ul", { class: "tz-list", id: "hb-tz-list", role: "listbox", "aria-label": "Time zones" });
    var x = svg("M4 4l8 8M12 4l-8 8");
    var head = h("div", { class: "tz-head" }, [
      h("h2", { id: "hb-tz-title", tabindex: "-1", text: "Time zone" }),
      h("button", { type: "button", class: "tz-close", "aria-label": "Close", on: { click: function () { hide(); } } }, [x])
    ]);
    dlg.appendChild(head);
    dlg.appendChild(h("div", { class: "tz-search" }, [input]));
    dlg.appendChild(list);
    document.body.appendChild(dlg);

    var opts = [], active = -1;
    function setActive(i, scroll) {
      if (active >= 0 && opts[active]) opts[active].classList.remove("active");
      active = i;
      if (i < 0 || !opts[i]) { input.removeAttribute("aria-activedescendant"); return; }
      opts[i].classList.add("active");
      input.setAttribute("aria-activedescendant", opts[i].id);
      if (scroll) opts[i].scrollIntoView({ block: "nearest" });
    }
    function option(z, n) {
      var sel = z === st.tz;
      var check = sel ? svg("M3 8.5l3.2 3L13 4.5") : h("span", { "aria-hidden": "true" });
      var li = h("li", { class: "tz-opt", role: "option", id: "hb-tz-o" + n, "aria-selected": sel ? "true" : "false", "data-z": z }, [
        check,
        h("span", { class: "tz-name", text: city(z) }),
        h("span", { class: "tz-meta", text: zoneAbbr(z) + " \u00b7 " + timeLabel(Date.now(), z) })
      ]);
      li.addEventListener("click", function () { choose(z); });
      li.addEventListener("mousemove", function () { var i = opts.indexOf(li); if (i !== active) setActive(i, false); });
      return li;
    }
    function fill() {
      var q = input.value.trim().toLowerCase();
      list.textContent = ""; opts = []; active = -1;
      var n = 0;
      function add(z) { var li = option(z, n++); opts.push(li); list.appendChild(li); }
      if (!q) {
        list.appendChild(h("li", { class: "tz-sec", role: "presentation", text: "Suggested" }));
        zones.forEach(add);
        if (ALL_ZONES.length) {
          list.appendChild(h("li", { class: "tz-sec", role: "presentation", text: "All time zones" }));
          ALL_ZONES.forEach(add);
        }
      } else {
        zones.concat(ALL_ZONES).forEach(function (z) {
          var hay = (z.replace(/_/g, " ") + " " + zoneAbbr(z)).toLowerCase();
          if (hay.indexOf(q) >= 0) add(z);
        });
        if (!opts.length) list.appendChild(h("li", { class: "tz-empty", role: "presentation", text: "No time zone matches \u201c" + input.value.trim() + "\u201d." }));
      }
      var cur = -1;
      opts.forEach(function (o, i) { if (o.getAttribute("data-z") === st.tz) cur = i; });
      setActive(q ? (opts.length ? 0 : -1) : cur, true);
    }
    function choose(z) { hide(); setTz(z); }
    // Let the menu (or the sheet on a phone) animate out before the dialog closes.
    var hiding = 0;
    function hide() {
      if (!dlg.open || hiding) return;
      if (calm.matches) { dlg.close(); return; }
      dlg.classList.add("closing");
      hiding = setTimeout(function () { hiding = 0; dlg.classList.remove("closing"); dlg.close(); }, isPhone() ? 170 : 110);
    }
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); hide(); });
    function place() {
      if (!dlg.open || isPhone()) { dlg.style.top = dlg.style.left = ""; return; }
      var b = document.getElementById("hb-tz");
      if (!b) return;
      var r = b.getBoundingClientRect();
      var w = dlg.offsetWidth, hgt = dlg.offsetHeight;
      var top = r.bottom + 6;
      if (top + hgt > window.innerHeight - 16 && r.top - 6 - hgt > 16) top = r.top - 6 - hgt;
      dlg.style.top = Math.max(16, top) + "px";
      dlg.style.left = Math.max(16, Math.min(r.left, window.innerWidth - w - 16)) + "px";
    }
    input.addEventListener("input", fill);
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); if (opts.length) setActive(Math.min(active + 1, opts.length - 1), true); }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (opts.length) setActive(Math.max(active - 1, 0), true); }
      else if (e.key === "Home" && !input.value) { e.preventDefault(); setActive(0, true); }
      else if (e.key === "End" && !input.value) { e.preventDefault(); setActive(opts.length - 1, true); }
      else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) choose(opts[active].getAttribute("data-z")); }
    });
    // A click on the dimmed area (outside the panel) closes it.
    dlg.addEventListener("click", function (e) {
      if (e.target !== dlg) return;
      var r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) hide();
    });
    dlg.addEventListener("close", function () {
      var b = document.getElementById("hb-tz");
      if (b) { b.setAttribute("aria-expanded", "false"); b.focus(); }
    });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return {
      open: function () {
        input.value = "";
        fill();
        dlg.showModal();
        place();
        var b = document.getElementById("hb-tz"); if (b) b.setAttribute("aria-expanded", "true");
        // On a phone, don't pop the keyboard over the list: start on the sheet's title.
        if (isPhone()) document.getElementById("hb-tz-title").focus(); else input.focus();
        if (active >= 0) opts[active].scrollIntoView({ block: "center" });
      }
    };
  }

  function tzSelect() {
    var chev = svg("M4 6l4 4 4-4");
    var btn = h("button", { type: "button", id: "hb-tz", class: "tz-btn", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-labelledby": "hb-tz-label hb-tz",
      on: { click: function () { if (!picker) picker = buildPicker(); picker.open(); } } }, [h("span", { text: zoneLabel(st.tz) }), chev]);
    return h("div", { class: "tz-row" }, [h("span", { id: "hb-tz-label", text: "Times shown in" }), btn]);
  }

  function renderPick(month) {
    var kids = [];
    var days = Object.keys(month.days).sort();
    if (month.status === "ok" && !st.day && days.length) st.day = days[0];
    if (month.status === "ok" && !days.length && !st.autoAdvanced && monthIdx(st.view) < monthIdx(maxView())) {
      // Nothing left this month (late in the month): jump once to the next.
      st.autoAdvanced = true; shift(1); return;
    }

    var ready = month.status === "ok";
    var waiting = month.status === "loading";
    var title = RESCHED ? "Pick a new time" : month.status === "error" ? "Times didn't load" : st.day ? longDay(st.day) : "Pick a day";
    var head = [waiting && !RESCHED ? h("p", { class: "h2" }, [sk("sk-h2")]) : heading(title)];
    if (RESCHED && cfg.current) head.push(h("p", { class: "muted", text: "Your current time: " + shortDay(dayKey(parts(cfg.current.startMs, st.tz))) + " at " + timeLabel(cfg.current.startMs, st.tz) }));
    if (RESCHED && ready && st.day) head.push(h("p", { class: "h3", text: longDay(st.day) }));
    else if (RESCHED && waiting) head.push(h("p", { class: "h3" }, [sk("sk-h3")]));
    head.push(tzSelect());
    kids.push(h("div", { class: "state" }, head));

    if (st.banner) kids.push(h("div", { class: "banner", role: "alert", text: st.banner }));

    var has = st.slot !== null;
    var cta = RESCHED ? (has ? (st.busy ? "Moving to " + timeLabel(st.slot, st.tz) : "Move to " + timeLabel(st.slot, st.tz)) : "Move my call") : "Continue";
    function bar() {
      return h("div", { class: "bar" }, [
        h("div", { class: "bar-time" }, [h("span", { text: "Your time" }), h("span", { text: has ? shortDay(st.day) + " at " + timeLabel(st.slot, st.tz) : "Pick a time" })]),
        h("button", { type: "button", id: "hb-continue", class: "btn btn-brass", disabled: !has || st.busy, "aria-busy": st.busy ? "true" : "false", text: cta,
          on: { click: function () {
            if (!has) return;
            if (RESCHED) { submitReschedule(); return; }
            st.step = "details"; st.fail = ""; st.tried = false; render(); focusRight();
          } } })
      ]);
    }
    if (month.status === "loading") {
      kids.push(h("p", { class: "sr-only", role: "status", text: "Loading open times" }));
      kids.push(skSlots());
      kids.push(bar());
    } else if (month.status === "error") {
      kids.push(h("div", { class: "box", role: "alert" }, [
        h("p", { text: "We couldn't load open times. Check your connection and try again." }),
        h("button", { type: "button", class: "btn btn-line", text: "Try again", on: { click: function () { delete st.cache[monthKey(st.view)]; loadMonth(st.view); } } })
      ]));
    } else if (!days.length) {
      var canNext = monthIdx(st.view) < monthIdx(maxView());
      kids.push(h("div", { class: "box" }, [
        h("p", { text: "No open times in " + MONTHS[st.view.m - 1] + "." + (canNext ? "" : " Check back later, new times open up as the calendar moves forward.") }),
        canNext ? h("button", { type: "button", class: "btn btn-line", text: "Show " + MONTHS[st.view.m % 12], on: { click: function () { shift(1); } } }) : null
      ]));
    } else {
      var list = month.days[st.day] || [];
      if (!list.length) {
        kids.push(h("div", { class: "box" }, [h("p", { text: "No open times on " + shortDay(st.day) + " in " + zoneLabel(st.tz) + ". Pick another day on the calendar." })]));
        return kids;
      }
      var groups = [["Morning", []], ["Afternoon", []], ["Evening", []]];
      list.forEach(function (ms) { var hr = parts(ms, st.tz).h; groups[hr < 12 ? 0 : hr < 17 ? 1 : 2][1].push(ms); });
      var wrap = h("div", { class: "slots" });
      groups.forEach(function (g) {
        if (!g[1].length) return;
        var grid = h("div", { class: "slot-grid" });
        g[1].forEach(function (ms) {
          grid.appendChild(h("button", { type: "button", class: "slot", "aria-pressed": ms === st.slot ? "true" : "false", text: timeLabel(ms, st.tz),
            on: { click: function () { st.slot = ms; render(); var b = document.getElementById("hb-continue"); if (b) b.focus(); } } }));
        });
        wrap.appendChild(h("div", { class: "slot-group", role: "group", "aria-label": g[0] }, [
          h("div", { class: "slot-group-head" }, [h("b", { text: g[0] }), h("span", { class: "muted", text: g[1].length + (g[1].length === 1 ? " time" : " times") })]),
          grid
        ]));
      });
      kids.push(wrap);
      if (st.fail) kids.push(failBanner());
      kids.push(bar());
    }
    return kids;
  }

  function failBanner() {
    return h("div", { class: "banner banner-err", role: "alert" }, [alertIcon(), h("span", { text: st.fail })]);
  }

  function field(id, label, input, err, optional) {
    return h("div", { class: "field" }, [
      h("label", { for: id }, [label, optional ? h("span", { class: "opt", text: " (optional)" }) : null]),
      input,
      err ? h("span", { class: "err", id: id + "-err", text: err }) : null
    ]);
  }

  function renderDetails() {
    var nameErr = st.tried && st.fieldErr.name ? "Enter your name so we know who's coming." : "";
    var emailErr = st.tried && st.fieldErr.email ? "Enter an email like name@example.com." : "";
    var name = h("input", { id: "hb-name", class: "input", autocomplete: "name", maxlength: "100", value: st.name, "aria-invalid": nameErr ? "true" : "false", "aria-describedby": nameErr ? "hb-name-err" : null, on: { input: function (e) { st.name = e.target.value; } } });
    var email = h("input", { id: "hb-email", class: "input", type: "email", autocomplete: "email", maxlength: "254", value: st.email, "aria-invalid": emailErr ? "true" : "false", "aria-describedby": emailErr ? "hb-email-err" : null, on: { input: function (e) { st.email = e.target.value; } } });
    var note = h("textarea", { id: "hb-note", rows: "3", maxlength: "1000", on: { input: function (e) { st.note = e.target.value; } } });
    note.value = st.note;
    var trap = h("div", { class: "hp", "aria-hidden": "true" }, [h("label", { for: "hb-website", text: "Leave this empty" }), h("input", { id: "hb-website", name: "website", tabindex: "-1", autocomplete: "off" })]);
    var t = timeLabel(st.slot, st.tz);
    var form = h("form", { class: "form", novalidate: true, on: { submit: function (e) { e.preventDefault(); submitBooking(form); } } }, [
      h("div", { class: "state" }, [heading("Your details"), h("p", { class: "muted", text: cfg.locationKnown ? "We'll send the invite and the call link to this email." : "We'll send the invite to this email." })]),
      field("hb-name", "Your name", name, nameErr),
      field("hb-email", "Email", email, emailErr),
      field("hb-note", "Anything we should know?", note, "", true),
      trap,
      st.fail ? failBanner() : null,
      h("div", { class: "bar" }, [
        h("span", { class: "bar-hint", text: "You can reschedule or cancel from the email." }),
        h("button", { type: "submit", class: "btn btn-brass", disabled: st.busy, "aria-busy": st.busy ? "true" : "false", text: st.busy ? "Booking " + t : "Book " + t })
      ])
    ]);
    return [form];
  }

  function renderDone() {
    var d = st.done;
    var tick = svg("M3.5 8.5l3 3L12.5 5");
    tick.setAttribute("width", "22"); tick.setAttribute("height", "22");
    return [h("div", { class: "state", role: "status" }, [
      h("span", { class: "done-mark" }, [tick]),
      heading(RESCHED ? "Your call is moved" : "You're booked"),
      h("p", { class: "muted", text: RESCHED ? "The updated invite is on its way to your inbox." : "The invite is on its way to your inbox." })
    ]), h("dl", { class: "facts" }, [
      h("dt", { text: "When" }), h("dd", { text: longDay(dayKey(parts(d.startMs, st.tz))) + ", " + rangeLabel(d.startMs, st.tz) + ", " + zoneName(st.tz) }),
      h("dt", { text: "Where" }), h("dd", { text: cfg.locationKnown ? "Video call. The link is in the invite." : "Video call. " + cfg.hostName + " sends the link." }),
      h("dt", { text: "Invite sent to" }), h("dd", { class: "wrap-any", text: d.email })
    ]), h("p", { class: "muted", text: "Need to move it? Use the link in that email." })];
  }

  function render() {
    var month = currentMonth();
    if (st.view && !st.cache[monthKey(st.view)]) loadMonth(st.view);
    var kids = st.step === "pick" ? renderPick(month) : st.step === "details" ? renderDetails() : renderDone();
    if (!kids) return;
    // A new step, day or month fades in; picking a time inside the same list redraws in place.
    var rightKey = st.step + "|" + st.tz + "|" + (st.step === "pick" ? monthKey(st.view) + "|" + month.status + "|" + st.day : "");
    var leftKey = st.step + "|" + st.tz + "|" + (st.step === "pick" ? monthKey(st.view) : "");
    renderLeft(month);
    if (leftKey !== lastLeftKey && lastLeftKey && leftStep.firstChild) leftStep.firstChild.classList.add("in");
    var active = document.activeElement && document.activeElement.id;
    var oldSlots = right.querySelector(".slots");
    var scroll = rightKey === lastRightKey && oldSlots ? oldSlots.scrollTop : 0;
    var step = h("div", { class: "step" + (rightKey !== lastRightKey && lastRightKey ? " in" : "") });
    kids.forEach(function (k) { if (k) step.appendChild(k); });
    right.textContent = "";
    right.appendChild(step);
    if (scroll) { var ns = right.querySelector(".slots"); if (ns) ns.scrollTop = scroll; }
    lastRightKey = rightKey; lastLeftKey = leftKey;
    lockHeight();
    if (active && active !== "hb-step-title") { var el = document.getElementById(active); if (el) el.focus(); }
  }

  // On a wide screen the card keeps the height of the calendar step through every step,
  // so it never jumps while it sits in the middle of the window.
  function lockHeight() {
    if (!card) return;
    if (!wide.matches) { card.style.minHeight = ""; return; }
    if (st.step !== "pick") return;
    var hgt = left.offsetHeight;
    if (hgt > (parseFloat(card.style.minHeight) || 0)) card.style.minHeight = hgt + "px";
  }
  var resizeT = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () { if (card && st.step === "pick") { card.style.minHeight = ""; lockHeight(); } else lockHeight(); }, 120);
  });

  // ---------- submit ----------
  function takenBack(ms) {
    st.step = "pick"; st.busy = false; st.slot = null;
    st.banner = "Someone just booked " + timeLabel(ms, st.tz) + ". Pick another time below.";
    delete st.cache[monthKey(st.view)];
    loadMonth(st.view); render(); focusRight();
  }

  function errorText(status, body) {
    if (status === 429 && body && body.error === "too_many") return "This email already has 3 upcoming calls booked. Use the links in your emails to move or cancel one.";
    if (status === 429) return "Too many tries in a short time. Wait a minute, then try again.";
    return "We couldn't save your booking. Check your connection and try again.";
  }

  function submitBooking(form) {
    if (st.busy) return;
    var emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(st.email.trim());
    st.fieldErr = { name: !st.name.trim(), email: !emailOk };
    if (st.fieldErr.name || st.fieldErr.email) {
      st.tried = true; render();
      var f = document.getElementById(st.fieldErr.name ? "hb-name" : "hb-email"); if (f) f.focus();
      return;
    }
    st.busy = true; st.fail = ""; render();
    var ms = st.slot;
    fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: cfg.event, startMs: ms, name: st.name.trim(), email: st.email.trim(), note: st.note.trim(), tz: st.tz, website: (form.querySelector("#hb-website") || {}).value || "" })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
    }).then(function (res) {
      if (res.status === 201) { st.busy = false; st.step = "done"; st.done = res.body; render(); focusRight(); return; }
      if (res.status === 409) { takenBack(ms); return; }
      if (res.status === 400 && res.body && res.body.fields) {
        st.busy = false; st.tried = true; st.fieldErr = { name: !!res.body.fields.name, email: !!res.body.fields.email };
        if (!st.fieldErr.name && !st.fieldErr.email) st.fail = errorText(400);
        render(); return;
      }
      st.busy = false; st.fail = errorText(res.status, res.body); render();
    }).catch(function () { st.busy = false; st.fail = errorText(0); render(); });
  }

  function submitReschedule() {
    if (st.busy || st.slot === null) return;
    st.busy = true; st.fail = ""; render();
    var ms = st.slot;
    fetch("/api/bookings/reschedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: cfg.token, startMs: ms, tz: st.tz })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
    }).then(function (res) {
      if (res.status === 200) { st.busy = false; st.step = "done"; st.done = res.body; render(); focusRight(); return; }
      if (res.status === 409) { takenBack(ms); return; }
      if (res.status === 404) { st.busy = false; st.fail = "This booking can't be moved anymore. It may have been cancelled."; render(); return; }
      st.busy = false; st.fail = errorText(res.status); render();
    }).catch(function () { st.busy = false; st.fail = errorText(0); render(); });
  }

  loadMonth(st.view);
  render();
})();
