// HoldBay admin. Plain JS like book.js. The page works as server-rendered forms; this file adds
// the time wheel, the days-off calendar, the cancel check and small touches (saves, toasts).
(function () {
  "use strict";
  var root = document.documentElement;

  // Focus rings are for keyboard use (same rule as the booking page).
  var NAV_KEYS = { Tab: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Home: 1, End: 1, PageUp: 1, PageDown: 1 };
  document.addEventListener("pointerdown", function () { root.setAttribute("data-input", "mouse"); }, true);
  document.addEventListener("keydown", function (e) { if (NAV_KEYS[e.key]) root.setAttribute("data-input", "key"); }, true);

  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "on") Object.keys(v).forEach(function (ev) { el.addEventListener(ev, v[ev]); });
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    (kids || []).forEach(function (c) { if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return el;
  }
  function svg(d) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("width", "16"); s.setAttribute("height", "16"); s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round");
    s.appendChild(p);
    return s;
  }
  function isPhone() { return window.matchMedia("(max-width: 600px)").matches; }
  function reduced() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }

  // ---------- toast after a save ----------
  var toast = document.querySelector("[data-toast]");
  if (toast) {
    // Drop ?msg= from the address so a reload doesn't show the note again; keep the #section.
    if (window.history.replaceState) window.history.replaceState(null, "", location.pathname + location.hash);
    var gone = function () { toast.classList.add("gone"); setTimeout(function () { toast.remove(); }, 250); };
    toast.querySelector(".toast-x").addEventListener("click", gone);
    if (toast.getAttribute("data-toast") === "ok") setTimeout(gone, 4500);
  }

  // ---------- forms: busy button, unsaved changes ----------
  var dirtyForms = [];
  function snapshot(f) { return new URLSearchParams(new FormData(f)).toString(); }
  document.querySelectorAll("form[data-track]").forEach(function (f) {
    var first = snapshot(f);
    var note = f.querySelector(".dirty");
    f._track = function () {
      var d = snapshot(f) !== first;
      if (note) note.textContent = d ? "Unsaved changes" : "";
      var i = dirtyForms.indexOf(f);
      if (d && i < 0) dirtyForms.push(f);
      if (!d && i >= 0) dirtyForms.splice(i, 1);
    };
    f.addEventListener("input", f._track);
    f.addEventListener("change", f._track);
  });
  window.addEventListener("beforeunload", function (e) {
    if (dirtyForms.length) { e.preventDefault(); e.returnValue = ""; }
  });
  document.addEventListener("submit", function (e) {
    if (e.defaultPrevented) return;
    var f = e.target;
    var b = e.submitter || f.querySelector("[type=submit]");
    if (f.dataset.sending) { e.preventDefault(); return; }
    f.dataset.sending = "1";
    var i = dirtyForms.indexOf(f);
    if (i >= 0) dirtyForms.splice(i, 1);
    if (b) b.setAttribute("aria-busy", "true");
  });
  // Coming back with the Back button shows the page from cache; clear the busy state.
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    document.querySelectorAll("form[data-sending]").forEach(function (f) { delete f.dataset.sending; });
    document.querySelectorAll("[aria-busy]").forEach(function (b) { b.removeAttribute("aria-busy"); });
  });

  // ---------- copy the booking link (empty state) ----------
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    if (!navigator.clipboard) return;
    b.hidden = false;
    b.addEventListener("click", function () {
      navigator.clipboard.writeText(b.getAttribute("data-copy")).then(function () {
        b.textContent = "Link copied";
        setTimeout(function () { b.textContent = "Copy link"; }, 2000);
      });
    });
  });

  // ---------- sheets (dialog): popover on desktop, bottom sheet on a phone ----------
  function sheet(id, labelId) {
    var dlg = h("dialog", { class: "sheet", id: id, "aria-labelledby": labelId });
    var hiding = 0;
    dlg._trigger = null;
    dlg._hide = function (after) {
      if (!dlg.open || hiding) return;
      dlg.classList.add("closing");
      hiding = setTimeout(function () {
        hiding = 0;
        dlg.classList.remove("closing");
        dlg.close();
        if (after) after();
      }, reduced() ? 0 : isPhone() ? 170 : 110);
    };
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); dlg._hide(); });
    // A click on the dim area outside the panel closes it.
    dlg.addEventListener("click", function (e) {
      if (e.target !== dlg) return;
      var r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg._hide();
    });
    dlg.addEventListener("close", function () {
      var t = dlg._trigger;
      dlg._trigger = null;
      if (t) { t.setAttribute("aria-expanded", "false"); if (document.contains(t)) t.focus(); }
    });
    document.body.appendChild(dlg);
    return dlg;
  }
  function openSheet(dlg, trigger, asPop) {
    dlg._trigger = trigger;
    if (trigger) trigger.setAttribute("aria-expanded", "true");
    var pop = asPop && !isPhone();
    dlg.classList.toggle("pop", pop);
    dlg.showModal();
    if (pop && trigger) {
      var r = trigger.getBoundingClientRect();
      var w = dlg.offsetWidth, hh = dlg.offsetHeight;
      var left = Math.max(16, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 16));
      var top = r.bottom + 8;
      if (top + hh > window.innerHeight - 16) top = Math.max(16, r.top - hh - 8);
      dlg.style.left = left + "px";
      dlg.style.top = top + "px";
    } else {
      dlg.style.left = ""; dlg.style.top = "";
    }
  }

  // ---------- time wheel ----------
  var HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  var MINS = [0, 15, 30, 45];
  function label12(min) {
    if (min === 1440) min = 0;
    var hh = Math.floor(min / 60), mm = min % 60;
    return (hh % 12 === 0 ? 12 : hh % 12) + ":" + (mm < 10 ? "0" : "") + mm + " " + (hh < 12 ? "AM" : "PM");
  }
  function toHHMM(min) { var hh = Math.floor(min / 60), mm = min % 60; return (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm; }
  function fromHHMM(s) { var m = /^(\d{2}):(\d{2})$/.exec(s || ""); return m ? +m[1] * 60 + +m[2] : null; }

  var wheel = null;
  function buildWheel() {
    var dlg = sheet("tp", "tp-title");
    var title = h("h2", { class: "sheet-title", id: "tp-title", tabindex: "-1" });
    var sub = h("p", { class: "sheet-sub", id: "tp-sub" });
    var setBtn = h("button", { type: "button", class: "btn btn-brass" });
    var cancelBtn = h("button", { type: "button", class: "btn btn-line", text: "Cancel", on: { click: function () { dlg._hide(); } } });
    var cols = [];
    function column(name, values, text) {
      var col = h("div", { class: "wheel-col", role: "spinbutton", tabindex: "0", "aria-label": name, "aria-describedby": "tp-sub" });
      col._values = values;
      col._i = 0;
      values.forEach(function (v, i) {
        col.appendChild(h("div", { class: "wheel-item", "aria-hidden": "true", text: text(v), on: { click: function () { pick(col, i, true); } } }));
      });
      var raf = 0, idle = 0;
      col.addEventListener("scroll", function () {
        if (!raf) raf = requestAnimationFrame(function () { raf = 0; mark(col, nearest(col)); });
        clearTimeout(idle);
        idle = setTimeout(function () { pick(col, nearest(col), false, true); }, 110);
      }, { passive: true });
      col.addEventListener("keydown", function (e) {
        var n = values.length, i = col._i;
        if (e.key === "ArrowDown") i = Math.min(n - 1, i + 1);
        else if (e.key === "ArrowUp") i = Math.max(0, i - 1);
        else if (e.key === "PageDown") i = Math.min(n - 1, i + 3);
        else if (e.key === "PageUp") i = Math.max(0, i - 3);
        else if (e.key === "Home") i = 0;
        else if (e.key === "End") i = n - 1;
        else if (e.key === "Enter") { e.preventDefault(); setBtn.click(); return; }
        else return;
        e.preventDefault();
        pick(col, i, true);
      });
      col._text = text;
      cols.push(col);
      return col;
    }
    function rowH(col) { var it = col.firstChild; return it ? it.offsetHeight : 44; }
    function nearest(col) { return Math.max(0, Math.min(col._values.length - 1, Math.round(col.scrollTop / rowH(col)))); }
    function mark(col, i) {
      for (var k = 0; k < col.children.length; k++) col.children[k].classList.toggle("sel", k === i);
    }
    function pick(col, i, scroll, fromScroll) {
      col._i = i;
      mark(col, i);
      col.setAttribute("aria-valuenow", String(i));
      col.setAttribute("aria-valuetext", col._text(col._values[i]));
      if (scroll) col.scrollTo({ top: i * rowH(col), behavior: reduced() ? "auto" : "smooth" });
      else if (!fromScroll) col.scrollTop = i * rowH(col);
      update();
    }
    var hourCol = column("Hour", HOURS, String);
    var minCol = column("Minutes", MINS, function (m) { return (m < 10 ? "0" : "") + m; });
    var perCol = column("AM or PM", ["AM", "PM"], String);
    [hourCol, minCol, perCol].forEach(function (c) { c.setAttribute("aria-valuemin", "0"); c.setAttribute("aria-valuemax", String(c._values.length - 1)); });

    function value() {
      var hh = HOURS[hourCol._i] % 12 + (perCol._i === 1 ? 12 : 0);
      return hh * 60 + MINS[minCol._i];
    }
    function update() { setBtn.textContent = "Set " + label12(value()); }

    dlg.appendChild(h("div", { class: "sheet-grab", "aria-hidden": "true" }));
    dlg.appendChild(h("div", { class: "sheet-head" }, [title, sub]));
    dlg.appendChild(h("div", { class: "wheel" }, [h("div", { class: "wheel-band", "aria-hidden": "true" }), hourCol, minCol, perCol]));
    dlg.appendChild(h("div", { class: "sheet-foot" }, [cancelBtn, setBtn]));

    var onSet = null;
    setBtn.addEventListener("click", function () { var v = value(); var cb = onSet; dlg._hide(function () { if (cb) cb(v); }); });

    return {
      open: function (trigger, opts) {
        title.textContent = opts.title;
        sub.textContent = opts.sub;
        onSet = opts.onSet;
        var min = opts.value === 1440 ? 0 : opts.value;
        var hh = Math.floor(min / 60), mm = min - hh * 60;
        openSheet(dlg, trigger, true);
        // Lay out the columns once the sheet is on screen, so the rows have a height.
        pick(hourCol, HOURS.indexOf(hh % 12 === 0 ? 12 : hh % 12), false);
        pick(minCol, Math.max(0, MINS.indexOf(mm - (mm % 15))), false);
        pick(perCol, hh < 12 ? 0 : 1, false);
        hourCol.focus({ preventScroll: true });
      }
    };
  }

  // ---------- weekly hours ----------
  var hoursForm = document.querySelector(".hours-form");
  if (hoursForm) {
    var zone = (document.querySelector("#hours .count") || {}).textContent || "";
    var rows = Array.prototype.slice.call(hoursForm.querySelectorAll(".week-row"));
    var rowState = function (row) {
      var ins = row.querySelectorAll("input[type=hidden]");
      return { start: ins[0], end: ins[1], on: row.querySelector("[data-switch]").checked, name: row.querySelector(".week-name").textContent };
    };
    var check = function (row) {
      var s = rowState(row);
      var a = fromHHMM(s.start.value), b = fromHHMM(s.end.value);
      var bad = s.on && a !== null && b !== null && b <= a;
      row.classList.toggle("bad", bad);
      row.querySelector(".week-err").hidden = !bad;
      return !bad;
    };
    var paint = function (row) {
      var s = rowState(row);
      var btns = row.querySelectorAll(".time-btn");
      var a = fromHHMM(s.start.value || s.start.getAttribute("data-keep"));
      var b = fromHHMM(s.end.value || s.end.getAttribute("data-keep"));
      btns[0].textContent = label12(a);
      btns[0].setAttribute("aria-label", s.name + " opens at " + label12(a));
      btns[1].textContent = label12(b);
      btns[1].setAttribute("aria-label", s.name + " closes at " + label12(b));
    };
    rows.forEach(function (row) {
      var sw = row.querySelector("[data-switch]");
      var s = rowState(row);
      sw.addEventListener("change", function () {
        var on = sw.checked;
        if (on) {
          s.start.value = s.start.getAttribute("data-keep");
          s.end.value = s.end.getAttribute("data-keep");
        } else {
          if (s.start.value) s.start.setAttribute("data-keep", s.start.value);
          if (s.end.value) s.end.setAttribute("data-keep", s.end.value);
          s.start.value = ""; s.end.value = "";
        }
        row.classList.toggle("off", !on);
        row.classList.remove("flip"); void row.offsetWidth; row.classList.add("flip");
        row.querySelector(".week-closed").textContent = on ? "" : "Closed";
        check(row);
        hoursForm._track();
      });
      row.querySelectorAll(".time-btn").forEach(function (btn) {
        var which = btn.getAttribute("data-time");
        btn.addEventListener("click", function () {
          if (!wheel) wheel = buildWheel();
          var input = which === "start" ? s.start : s.end;
          var cur = fromHHMM(input.value || input.getAttribute("data-keep"));
          wheel.open(btn, {
            title: s.name + (which === "start" ? " opens at" : " closes at"),
            sub: zone,
            value: cur === null ? (which === "start" ? 540 : 1020) : cur,
            onSet: function (v) {
              // Midnight as an end time means the end of the day.
              if (which === "end" && v === 0) v = 1440;
              input.value = toHHMM(v);
              input.setAttribute("data-keep", input.value);
              paint(row);
              check(row);
              hoursForm._track();
            }
          });
        });
      });
    });
    hoursForm.addEventListener("submit", function (e) {
      var firstBad = null;
      rows.forEach(function (r) { if (!check(r) && !firstBad) firstBad = r; });
      if (firstBad) { e.preventDefault(); firstBad.querySelector(".time-btn[data-time=end]").focus(); }
    });
  }

  // ---------- days off calendar ----------
  var cal = document.getElementById("dcal");
  var act = document.getElementById("dcal-act");
  if (cal && act) {
    var data = JSON.parse((document.getElementById("dcal-data") || {}).textContent || "{}");
    var blocked = {};
    (data.blocked || []).forEach(function (d) { blocked[d] = 1; });
    var today = cal.getAttribute("data-today");
    var openDays = (cal.getAttribute("data-open") || "").split(",").filter(Boolean).map(Number);
    var WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    var t = today.split("-").map(Number);
    var minIdx = t[0] * 12 + t[1] - 1, maxIdx = minIdx + 18;
    var view = minIdx, sel = null, focusKey = today;
    var key = function (y, m, d) { return y + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d; };
    var parse = function (k) { var a = k.split("-").map(Number); return { y: a[0], m: a[1], d: a[2], wd: new Date(Date.UTC(a[0], a[1] - 1, a[2])).getUTCDay() }; };
    var shortLabel = function (k) { var p = parse(k); return WD[p.wd].slice(0, 3) + ", " + MONTHS[p.m - 1].slice(0, 3) + " " + p.d; };
    var addDays = function (k, n) { var p = parse(k); var d = new Date(Date.UTC(p.y, p.m - 1, p.d + n)); return key(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); };
    var idxOf = function (k) { var p = parse(k); return p.y * 12 + p.m - 1; };

    var renderAct = function () {
      var hidden = act.querySelector("input[name=day]");
      while (act.lastChild && act.lastChild !== hidden) act.removeChild(act.lastChild);
      var box;
      if (!sel) {
        hidden.value = "";
        box = h("p", { class: "dcal-hint", text: "Pick a day to take it off, or a held day to open it again." });
      } else {
        hidden.value = sel;
        var off = !!blocked[sel];
        act.setAttribute("action", off ? "/admin/blocked/remove" : "/admin/blocked");
        var p = parse(sel);
        var note = off ? "is a day off" : openDays.indexOf(p.wd) < 0 ? "is already closed by your hours" : "is open for bookings";
        box = h("div", { class: "dcal-sel in" }, [
          h("p", { class: "dcal-pick", text: shortLabel(sel) }),
          h("p", { class: "dcal-hint", text: note.charAt(0).toUpperCase() + note.slice(1) + "." })
        ]);
        act.appendChild(box);
        box = h("button", { type: "submit", class: off ? "btn btn-line btn-sm" : "btn btn-brass btn-sm", text: off ? "Open it again" : "Take the day off" });
      }
      box.classList.add("in");
      act.appendChild(box);
    };

    var render = function (animate, focus) {
      var y = Math.floor(view / 12), m = (view % 12) + 1;
      var first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
      var count = new Date(Date.UTC(y, m, 0)).getUTCDate();
      while (cal.firstChild) cal.removeChild(cal.firstChild);
      var title = h("h3", { class: "dcal-month", id: "dcal-title", "aria-live": "polite", text: MONTHS[m - 1] + " " + y });
      var prev = h("button", { type: "button", class: "icon-btn-lt", "aria-label": "Previous month", disabled: view <= minIdx, on: { click: function () { go(view - 1); } } }, [svg("M10 3 5 8l5 5")]);
      var next = h("button", { type: "button", class: "icon-btn-lt", "aria-label": "Next month", disabled: view >= maxIdx, on: { click: function () { go(view + 1); } } }, [svg("m6 3 5 5-5 5")]);
      cal.appendChild(h("div", { class: "dcal-head" }, [title, h("div", { class: "dcal-nav" }, [prev, next])]));
      var grid = h("div", { class: "dcal-grid", role: "group", "aria-labelledby": "dcal-title" });
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach(function (w) { grid.appendChild(h("div", { class: "dcal-wd", "aria-hidden": "true", text: w })); });
      for (var b = 0; b < first; b++) grid.appendChild(h("span", { class: "dday blank", "aria-hidden": "true" }));
      if (idxOf(focusKey) !== view) focusKey = key(y, m, view === minIdx ? t[2] : 1);
      for (var d = 1; d <= count; d++) {
        (function (d) {
          var k = key(y, m, d);
          var wd = (first + d - 1) % 7;
          var past = k < today, off = !!blocked[k];
          var cls = "dday" + (off ? " off" : "") + (k === sel ? " sel" : "") + (k === today ? " today" : "") + (openDays.indexOf(wd) < 0 ? " closed" : "");
          var lbl = WD[wd] + ", " + MONTHS[m - 1] + " " + d + (off ? ", day off" : "") + (k === today ? ", today" : "");
          grid.appendChild(h("button", {
            type: "button", class: cls, "data-k": k, "aria-label": lbl, "aria-pressed": k === sel ? "true" : "false",
            disabled: past, tabindex: k === focusKey ? "0" : "-1", text: String(d),
            on: { click: function () { sel = sel === k ? null : k; focusKey = k; render(false, true); renderAct(); } }
          }));
        })(d);
      }
      var body = h("div", { class: "dcal-body" + (animate ? " in" : "") }, [grid, h("div", { class: "dcal-legend", "aria-hidden": "true" }, [
        h("span", null, [h("i"), "Day off"]),
        h("span", null, [h("i", { class: "dot" }), "Today"])
      ])]);
      cal.appendChild(body);
      grid.addEventListener("keydown", function (e) {
        var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (!step) return;
        e.preventDefault();
        var k = addDays(focusKey, step);
        if (k < today || idxOf(k) > maxIdx) return;
        focusKey = k;
        if (idxOf(k) !== view) { view = idxOf(k); render(true, true); }
        else render(false, true);
      });
      if (focus) { var f = grid.querySelector('[data-k="' + focusKey + '"]'); if (f) f.focus(); }
    };
    var go = function (i) { view = Math.max(minIdx, Math.min(maxIdx, i)); render(true); };
    render(false);
    renderAct();
  }

  // ---------- cancel a call: ask first ----------
  var confirmDlg = null;
  document.querySelectorAll("form[data-confirm=cancel]").forEach(function (f) {
    f.addEventListener("submit", function (e) {
      if (f.dataset.ok) return;
      e.preventDefault();
      if (!confirmDlg) {
        confirmDlg = sheet("cf", "cf-title");
        confirmDlg.appendChild(h("div", { class: "sheet-grab", "aria-hidden": "true" }));
        confirmDlg.appendChild(h("div", { class: "sheet-head" }, [h("h2", { class: "sheet-title", id: "cf-title" }), h("p", { class: "sheet-sub", id: "cf-sub" })]));
        confirmDlg.setAttribute("aria-describedby", "cf-sub");
        confirmDlg.appendChild(h("div", { class: "sheet-foot" }, [
          h("button", { type: "button", class: "btn btn-line", id: "cf-keep", text: "Keep it", on: { click: function () { confirmDlg._hide(); } } }),
          h("button", { type: "button", class: "btn btn-danger", id: "cf-go", text: "Cancel call" })
        ]));
      }
      var guest = f.getAttribute("data-guest") || "the guest";
      var firstName = guest.split(/\s+/)[0];
      confirmDlg.querySelector("#cf-title").textContent = "Cancel the call with " + guest + "?";
      confirmDlg.querySelector("#cf-sub").textContent = f.getAttribute("data-when") + ". " + firstName + " gets an email saying it's cancelled.";
      var go = confirmDlg.querySelector("#cf-go");
      go.onclick = function () {
        f.dataset.ok = "1";
        go.setAttribute("aria-busy", "true");
        f.requestSubmit ? f.requestSubmit() : f.submit();
      };
      openSheet(confirmDlg, f.querySelector("button"), false);
      confirmDlg.querySelector("#cf-keep").focus();
    });
  });
})();
