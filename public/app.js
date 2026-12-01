// ===== RoomBook: клиентская часть =====
const API = location.protocol === "file:" ? "http://localhost:3000/api" : "/api";
const TYPE_KEYS = ["lecture", "computer", "lab", "conference"];
const OPEN = "08:00", CLOSE = "22:00";
const PER_PAGE = 8;

let token = (() => { try { return localStorage.getItem("rb_token") || ""; } catch (e) { return ""; } })();
let user = null;
let rooms = [], bookings = [], users = [], stats = null;
let tab = "rooms";
let preset = null;          // значения для формы брони при переходе из списка аудиторий
let authMode = "login";
let lastBookMsg = null;     // сообщение об успешной брони после перерисовки

const $ = id => document.getElementById(id);
const appEl = $("app"), authEl = $("auth"), view = $("view"), statsEl = $("stats"), tabsEl = $("tabs");

function pad(n) { return String(n).padStart(2, "0"); }
function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function today() { return isoDate(new Date()); }
function addDays(iso, n) { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return isoDate(d); }
function nowTime() { const d = new Date(); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function fmtDate(s) { const p = String(s).slice(0, 10).split("-"); return p[2] + "." + p[1] + "." + p[0]; }
function typeName(k) { return t("t_" + k); }
function isAdmin() { return user && user.role === "admin"; }
function initials(name) { return String(name || "?").trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase(); }

// ---------- Иконки (inline SVG) ----------
const ICONS = {
  rooms: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  schedule: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  bookings: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  book: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  analytics: '<path d="M21.2 15.9A10 10 0 1 1 8 2.8"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  add: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  seat: '<path d="M17 21v-2a4 4 0 0 0-4-4H11a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>'
};
function icon(name, size) {
  return '<svg class="i" width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
}

// ---------- Запросы к серверу ----------
async function api(path, opts) {
  opts = opts || {};
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  let res;
  try {
    res = await fetch(API + path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  } catch (e) {
    return { ok: false, status: 0, data: { error: "network" } };
  }
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (res.status === 401 && !path.startsWith("/auth/login")) {
    if (user) { toast(t("err_auth_required"), "err"); logoutLocal(); }
  }
  return { ok: res.ok, status: res.status, data };
}
function errText(data) { return t("err_" + ((data && data.error) || "server"), data && data.params); }

// ---------- Уведомления и модальное окно ----------
function toast(text, kind) {
  const el = document.createElement("div");
  el.className = "toast " + (kind || "ok");
  el.textContent = text;
  $("toasts").appendChild(el);
  setTimeout(() => el.classList.add("hide"), 3200);
  setTimeout(() => el.remove(), 3700);
}

let modalOnClose = null;
function openModal(title, html, opts) {
  opts = opts || {};
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = html;
  $("modal").querySelector(".modal-box").className = "modal-box" + (opts.wide ? " wide" : "");
  $("modal").hidden = false;
  document.body.classList.add("no-scroll");
  modalOnClose = opts.onClose || null;
  setTimeout(() => { const f = $("modal-body").querySelector("input,select,button"); if (f) f.focus(); }, 30);
}
function closeModal() {
  if ($("modal").hidden) return;
  $("modal").hidden = true;
  document.body.classList.remove("no-scroll");
  const cb = modalOnClose; modalOnClose = null;
  if (cb) cb();
}
$("modal-x").addEventListener("click", closeModal);
$("modal").addEventListener("mousedown", e => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

function confirmBox(text) {
  return new Promise(resolve => {
    let answered = false;
    openModal(t("confirm"), '<p class="confirm-text">' + esc(text) + '</p><div class="row end">' +
      '<button class="btn ghost" id="cf_no" type="button">' + t("no") + '</button>' +
      '<button class="btn danger" id="cf_yes" type="button">' + t("yes") + '</button></div>',
      { onClose: () => { if (!answered) resolve(false); } });
    $("cf_yes").onclick = () => { answered = true; closeModal(); resolve(true); };
    $("cf_no").onclick = () => { answered = true; closeModal(); resolve(false); };
    setTimeout(() => $("cf_no").focus(), 40);
  });
}

// ---------- Переключатель языка ----------
document.addEventListener("click", e => {
  const b = e.target.closest("[data-lang]");
  if (!b) return;
  setLang(b.dataset.lang);
  if (user) renderApp(); else renderAuth();
});

// =====================================================================
//                          ВХОД И РЕГИСТРАЦИЯ
// =====================================================================
function renderAuth() {
  document.title = "RoomBook — " + t(authMode === "login" ? "login" : "register");
  appEl.hidden = true;
  authEl.hidden = false;
  const reg = authMode === "register";
  authEl.innerHTML =
  '<section class="auth-hero">' +
    '<div class="brand"><span class="logo">R</span><div>RoomBook<small>' + t("brand_sub") + '</small></div></div>' +
    '<div class="auth-hero-text"><h1>' + t("auth_title") + '</h1><p>' + t("auth_text") + '</p>' +
      '<ul class="auth-feats">' +
        '<li><span>' + icon("search", 20) + '</span>' + t("auth_f1") + '</li>' +
        '<li><span>' + icon("schedule", 20) + '</span>' + t("auth_f2") + '</li>' +
        '<li><span>' + icon("analytics", 20) + '</span>' + t("auth_f3") + '</li>' +
      '</ul></div>' +
    '<div class="auth-hero-foot">© ' + new Date().getFullYear() + ' RoomBook</div>' +
  '</section>' +
  '<section class="auth-main">' +
    '<div class="auth-top">' + langSwitchHTML("light") + '</div>' +
    '<div class="auth-card">' +
      '<div class="seg" role="tablist">' +
        '<button type="button" role="tab" data-mode="login" aria-selected="' + !reg + '">' + t("login") + '</button>' +
        '<button type="button" role="tab" data-mode="register" aria-selected="' + reg + '">' + t("register") + '</button>' +
      '</div>' +
      '<h2>' + t(reg ? "register_title" : "login_title") + '</h2>' +
      '<p class="auth-sub">' + t(reg ? "register_sub" : "login_sub") + '</p>' +
      '<form id="af" novalidate>' +
        (reg ? field("au_name", t("full_name"), "text", t("name_ph"), "name") : "") +
        field("au_email", t("email"), "email", "name@mail.kz", "email") +
        (reg ? field("au_phone", t("phone") + ' <span class="opt">(' + (lang === "en" ? "optional" : lang === "kk" ? "міндетті емес" : "необязательно") + ')</span>', "tel", t("phone_ph"), "tel") : "") +
        passField("au_pass", t("password"), reg ? "new-password" : "current-password") +
        (reg ? passField("au_pass2", t("password2"), "new-password") : "") +
        (reg ? '<div class="pw-meter" id="pw_meter"><i></i><i></i><i></i><i></i></div>' : "") +
        '<div class="msg" id="au_msg" role="alert"></div>' +
        '<button class="btn block" type="submit" id="au_btn">' + t(reg ? "do_register" : "do_login") + '</button>' +
      '</form>' +
      '<p class="auth-switch">' + t(reg ? "have_account" : "no_account") + ' <a href="#" data-mode="' + (reg ? "login" : "register") + '">' + t(reg ? "login" : "register") + '</a></p>' +
      (reg ? "" : '<p class="demo">' + t("demo_hint") + '</p>') +
    '</div>' +
  '</section>';

  function field(id, label, type, ph, ac) {
    return '<div class="fld"><label for="' + id + '">' + label + '</label><input id="' + id + '" type="' + type + '" placeholder="' + esc(ph) + '" autocomplete="' + ac + '"></div>';
  }
  function passField(id, label, ac) {
    return '<div class="fld"><label for="' + id + '">' + label + '</label><div class="pw"><input id="' + id + '" type="password" placeholder="' + (id === "au_pass" && reg ? esc(t("pass_ph")) : "••••••••") + '" autocomplete="' + ac + '">' +
      '<button type="button" class="pw-eye" data-eye="' + id + '" aria-label="' + t("show_pass") + '">' + icon("eye", 17) + '</button></div></div>';
  }

  authEl.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", e => {
    e.preventDefault(); authMode = b.dataset.mode; renderAuth();
  }));
  authEl.querySelectorAll("[data-eye]").forEach(b => b.addEventListener("click", () => {
    const i = $(b.dataset.eye); i.type = i.type === "password" ? "text" : "password";
  }));
  if (reg) $("au_pass").addEventListener("input", () => {
    const v = $("au_pass").value;
    const score = (v.length >= 8) + /[a-zа-яәғқңөұүһі]/i.test(v) + /\d/.test(v) + (/[^a-zа-яәғқңөұүһі\d]/i.test(v) || v.length >= 12);
    $("pw_meter").dataset.score = v ? score : 0;
  });

  $("af").addEventListener("submit", async e => {
    e.preventDefault();
    const m = $("au_msg");
    const show = txt => { m.className = "msg err"; m.textContent = txt; };
    const email = $("au_email").value.trim(), pass = $("au_pass").value;
    let body;
    if (reg) {
      const name = $("au_name").value.trim();
      if (name.length < 2) return show(t("err_name_short"));
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return show(t("err_email_bad"));
      if (pass.length < 8 || !/\d/.test(pass) || !/[^\d\s]/.test(pass)) return show(t("err_password_weak"));
      if (pass !== $("au_pass2").value) return show(t("pass_mismatch"));
      body = { full_name: name, email, phone: $("au_phone").value.trim(), password: pass };
    } else {
      if (!email || !pass) return show(t("err_fill_all"));
      body = { email, password: pass };
    }
    const btn = $("au_btn"); btn.disabled = true; btn.classList.add("loading");
    const r = await api(reg ? "/auth/register" : "/auth/login", { method: "POST", body });
    btn.disabled = false; btn.classList.remove("loading");
    if (!r.ok) return show(errText(r.data));
    token = r.data.token; user = r.data.user;
    try { localStorage.setItem("rb_token", token); } catch (err) {}
    tab = "rooms";
    startApp();
  });
  setTimeout(() => { const f = $(reg ? "au_name" : "au_email"); if (f) f.focus(); }, 30);
}

function logoutLocal() {
  token = ""; user = null; rooms = []; bookings = []; users = []; stats = null;
  try { localStorage.removeItem("rb_token"); } catch (e) {}
  closeModal();
  authMode = "login";
  renderAuth();
}
async function logout() {
  await api("/auth/logout", { method: "POST" });
  logoutLocal();
}

// =====================================================================
//                              ПРИЛОЖЕНИЕ
// =====================================================================
function startApp() {
  authEl.hidden = true;
  authEl.innerHTML = "";
  appEl.hidden = false;
  renderApp();
  loadData();
}

async function loadData() {
  const [r, b] = await Promise.all([api("/rooms"), api("/bookings")]);
  if (!user) return;
  if (!r.ok || !b.ok) {
    view.innerHTML = '<div class="panel"><div class="msg err">' + esc(r.status === 0 ? t("server_down") : errText(r.data)) + '</div></div>';
    return;
  }
  rooms = r.data; bookings = b.data;
  if (isAdmin() && tab === "users") await loadUsers();
  render();
}
async function loadUsers() {
  const r = await api("/users");
  if (r.ok) users = r.data;
}

// ---------- Логика занятости ----------
function isFree(roomId, date, start, end) {
  return !bookings.some(b => b.status === "active" && b.room_id === roomId && b.booking_date === date && b.start_time < end && b.end_time > start);
}
function busyNow(roomId) {
  const tm = nowTime();
  return bookings.some(b => b.status === "active" && b.room_id === roomId && b.booking_date === today() && b.start_time <= tm && tm < b.end_time);
}

// ---------- Каркас: боковая панель, вкладки, статистика ----------
function tabList() {
  const list = [["rooms"], ["schedule"], ["bookings"], ["book"], ["analytics"]];
  if (isAdmin()) list.push(["add"], ["users"]);
  return list;
}

function renderApp() {
  $("brand-sub").textContent = t("brand_sub");
  $("side-lang").innerHTML = '<label>' + t("language") + '</label>' + langSwitchHTML();
  $("me").innerHTML =
    '<div class="avatar">' + esc(initials(user.full_name)) + '</div>' +
    '<div class="me-info"><b title="' + esc(user.full_name) + '">' + esc(user.full_name) + '</b>' +
      '<span class="role-pill ' + user.role + '">' + t("role_" + user.role) + '</span></div>' +
    '<button class="icon-btn light" id="logout" type="button" title="' + t("logout") + '" aria-label="' + t("logout") + '">' + icon("logout") + '</button>';
  $("logout").onclick = logout;
  tickClock();
  render();
}

function render() {
  if (!user) return;
  const list = tabList();
  if (!list.some(x => x[0] === tab)) tab = "rooms";
  const title = t("tab_" + tab);
  $("page-title").textContent = title;
  document.title = "RoomBook — " + title;
  tabsEl.innerHTML = list.map(x => '<button role="tab" data-t="' + x[0] + '" aria-selected="' + (tab === x[0]) + '"><span class="ico">' + icon(x[0]) + '</span>' + t("tab_" + x[0]) + '</button>').join("");
  statsEl.hidden = tab === "analytics" || tab === "users";
  if (!statsEl.hidden) renderStats();
  if (tab === "rooms") viewRooms();
  else if (tab === "schedule") viewSchedule();
  else if (tab === "bookings") viewBookings();
  else if (tab === "book") viewBook();
  else if (tab === "analytics") viewAnalytics();
  else if (tab === "users") viewUsers();
  else viewAdd();
}

tabsEl.addEventListener("click", async e => {
  const b = e.target.closest("button");
  if (!b) return;
  tab = b.dataset.t; preset = null; lastBookMsg = null;
  if (tab === "users") await loadUsers();
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

function renderStats() {
  const todayCount = bookings.filter(b => b.status === "active" && b.booking_date === today()).length;
  const freeNow = rooms.filter(r => !busyNow(r.id)).length;
  const cap = rooms.reduce((a, r) => a + r.capacity, 0);
  const card = (lbl, val, color, ico) => '<div class="stat-card"><div class="stat-ico">' + ico + '</div><div><div class="lbl">' + lbl + '</div><div class="val"' + (color ? ' style="color:' + color + '"' : "") + '>' + val + '</div></div></div>';
  statsEl.innerHTML =
    card(t("st_rooms"), rooms.length, "", icon("rooms", 20)) +
    card(t("st_today"), todayCount, "var(--primary)", icon("clock", 20)) +
    card(t("st_free"), freeNow, "var(--ok)", icon("check", 20)) +
    card(t("st_cap"), cap, "", icon("seat", 20));
}

// Часы в шапке
function tickClock() {
  const loc = lang === "kk" ? "kk-KZ" : lang === "en" ? "en-GB" : "ru-RU";
  let s;
  try { s = new Date().toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" }); } catch (e) { s = fmtDate(today()); }
  $("clock").textContent = s.charAt(0).toUpperCase() + s.slice(1) + " · " + nowTime();
}
setInterval(tickClock, 15000);

// ---------- Пагинация ----------
const PAGE = { rooms: 1, bookings: 1, users: 1 };
function paginate(rows, key) {
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  if (PAGE[key] > pages) PAGE[key] = pages;
  const p = PAGE[key];
  return { slice: rows.slice((p - 1) * PER_PAGE, p * PER_PAGE), pages, page: p };
}
function pagerHTML(pg, key) {
  if (pg.pages <= 1) return "";
  let h = '<div class="pager" data-pager="' + key + '">';
  h += '<button class="pg" data-p="' + (pg.page - 1) + '"' + (pg.page === 1 ? " disabled" : "") + '>‹ ' + t("prev") + '</button>';
  for (let i = 1; i <= pg.pages; i++) h += '<button class="pg num" data-p="' + i + '"' + (i === pg.page ? ' aria-current="page"' : "") + '>' + i + '</button>';
  h += '<button class="pg" data-p="' + (pg.page + 1) + '"' + (pg.page === pg.pages ? " disabled" : "") + '>' + t("next") + ' ›</button></div>';
  return h;
}
function bindPager(container, key, redraw) {
  container.querySelectorAll('[data-pager="' + key + '"] button').forEach(b => b.addEventListener("click", () => {
    PAGE[key] = Number(b.dataset.p); redraw();
  }));
}

// =====================================================================
//              АУДИТОРИИ: поиск, фильтры, сортировка
// =====================================================================
const F = {
  rooms: { q: "", building: "all", type: "all", cap: "", sort: "name", onlyFree: false, date: today(), start: "09:00", end: "10:30" },
  bookings: { q: "", room: "all", status: "active", date: "", upcoming: false, mine: false },
  schedule: { date: today(), building: "all" },
  analytics: { from: addDays(today(), -13), to: addDays(today(), 7), preset: "p14" }
};

function buildingOptions(selected) {
  return [...new Set(rooms.map(r => r.building))].map(b => '<option value="' + esc(b) + '"' + (selected === b ? " selected" : "") + '>' + esc(b) + '</option>').join("");
}

function viewRooms() {
  const f = F.rooms;
  view.innerHTML =
  '<div class="panel">' +
    '<div class="toolbar">' +
      '<div class="grow"><label for="r_q">' + t("search") + '</label><input id="r_q" type="search" value="' + esc(f.q) + '" placeholder="' + t("search_rooms_ph") + '"></div>' +
      '<div><label for="r_b">' + t("building") + '</label><select id="r_b"><option value="all">' + t("all_buildings") + '</option>' + buildingOptions(f.building) + '</select></div>' +
      '<div><label for="r_t">' + t("type") + '</label><select id="r_t"><option value="all">' + t("all_types") + '</option>' +
        TYPE_KEYS.map(k => '<option value="' + k + '"' + (f.type === k ? " selected" : "") + '>' + typeName(k) + '</option>').join("") + '</select></div>' +
      '<div style="min-width:120px"><label for="r_c">' + t("cap_from") + '</label><input id="r_c" type="number" min="1" value="' + esc(f.cap) + '" placeholder="0"></div>' +
      '<div><label for="r_s">' + t("sort") + '</label><select id="r_s">' +
        ["name", "cap_desc", "cap_asc"].map(k => '<option value="' + k + '"' + (f.sort === k ? " selected" : "") + '>' + t("sort_" + k) + '</option>').join("") + '</select></div>' +
    '</div>' +
    '<div class="toolbar sub">' +
      '<div><label class="check"><input type="checkbox" id="r_f"' + (f.onlyFree ? " checked" : "") + '> ' + t("only_free") + '</label></div>' +
      '<div><label for="r_d">' + t("date") + '</label><input id="r_d" type="date" value="' + f.date + '"></div>' +
      '<div><label for="r_st">' + t("from") + '</label><input id="r_st" type="time" min="' + OPEN + '" max="' + CLOSE + '" step="1800" value="' + f.start + '"></div>' +
      '<div><label for="r_en">' + t("to") + '</label><input id="r_en" type="time" min="' + OPEN + '" max="' + CLOSE + '" step="1800" value="' + f.end + '"></div>' +
      '<button class="btn ghost" id="r_reset" type="button">' + t("reset") + '</button>' +
    '</div>' +
  '</div>' +
  '<div class="panel scroll" id="r_res"></div>';

  ["r_q", "r_b", "r_t", "r_c", "r_s", "r_f", "r_d", "r_st", "r_en"].forEach(id => $(id).addEventListener("input", () => {
    f.q = $("r_q").value; f.building = $("r_b").value; f.type = $("r_t").value; f.cap = $("r_c").value;
    f.sort = $("r_s").value; f.onlyFree = $("r_f").checked; f.date = $("r_d").value; f.start = $("r_st").value; f.end = $("r_en").value;
    PAGE.rooms = 1;
    updateRooms();
  }));
  $("r_reset").onclick = () => {
    F.rooms = { q: "", building: "all", type: "all", cap: "", sort: "name", onlyFree: false, date: today(), start: "09:00", end: "10:30" };
    PAGE.rooms = 1; viewRooms();
  };
  updateRooms();
}

function updateRooms() {
  const f = F.rooms;
  const q = f.q.trim().toLowerCase();
  const slotOk = f.date && f.start && f.end && f.start < f.end;

  const rows = rooms.filter(r => {
    if (f.building !== "all" && r.building !== f.building) return false;
    if (f.type !== "all" && r.type !== f.type) return false;
    if (f.cap && r.capacity < Number(f.cap)) return false;
    if (q && (r.name + " " + r.building + " " + r.equipment + " " + typeName(r.type)).toLowerCase().indexOf(q) === -1) return false;
    if (f.onlyFree && slotOk && !isFree(r.id, f.date, f.start, f.end)) return false;
    return true;
  });
  rows.sort((a, b) => f.sort === "cap_desc" ? b.capacity - a.capacity : f.sort === "cap_asc" ? a.capacity - b.capacity : a.name.localeCompare(b.name, undefined, { numeric: true }));
  const pg = paginate(rows, "rooms");

  let h = '<div class="count">' + t("found_rooms") + ': <b>' + rows.length + '</b></div>';
  if (f.onlyFree && !slotOk) h += '<div class="note warn-note">' + t("bad_slot") + '</div>';
  if (!rows.length) {
    h += '<div class="empty"><div class="empty-ico">' + icon("search", 36) + '</div>' + t("nothing_found") + '</div>';
  } else {
    h += '<table><thead><tr><th>' + t("col_room") + '</th><th>' + t("col_building") + '</th><th>' + t("col_type") + '</th><th>' + t("col_seats") + '</th><th>' + t("col_eq") + '</th><th>' + t("col_status") + '</th><th>' + t("col_action") + '</th></tr></thead><tbody>';
    pg.slice.forEach(r => {
      const busy = busyNow(r.id);
      h += '<tr><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.building) + ', ' + r.floor + ' ' + t("floor_short") + '</td><td><span class="tag type-' + r.type + '">' + typeName(r.type) + '</span></td>' +
        '<td>' + r.capacity + '</td><td class="eq">' + esc(r.equipment || "—") + '</td>' +
        '<td>' + (busy ? '<span class="tag debt"><i class="dot"></i>' + t("busy_now") + '</span>' : '<span class="tag ok"><i class="dot"></i>' + t("free") + '</span>') + '</td>' +
        '<td class="actions"><button class="btn btn-sm" data-book="' + r.id + '">' + t("book_btn") + '</button>' +
        (isAdmin() ? '<button class="btn btn-sm ghost" data-edit="' + r.id + '">' + t("edit") + '</button><button class="btn btn-sm ghost danger-text" data-del="' + r.id + '">' + t("delete") + '</button>' : '') + '</td></tr>';
    });
    h += '</tbody></table>' + pagerHTML(pg, "rooms");
  }
  const box = $("r_res");
  box.innerHTML = h;
  box.querySelectorAll("[data-book]").forEach(b => b.onclick = () => goBook(Number(b.dataset.book)));
  box.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editRoom(Number(b.dataset.edit)));
  box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => deleteRoom(Number(b.dataset.del)));
  bindPager(box, "rooms", updateRooms);
}

function goBook(id) {
  const f = F.rooms;
  preset = { room_id: id, date: f.onlyFree && f.date ? f.date : today(), start: f.onlyFree ? f.start : "09:00", end: f.onlyFree ? f.end : "10:30" };
  tab = "book";
  render();
}

async function deleteRoom(id) {
  const r = rooms.find(x => x.id === id);
  if (!(await confirmBox(t("confirm_del_room", { name: r.name })))) return;
  const res = await api("/rooms/" + id, { method: "DELETE" });
  if (res.ok) { toast(t("delete") + ": " + r.name); loadData(); } else toast(errText(res.data), "err");
}

// Форма аудитории (общая для добавления и редактирования)
function roomFormHTML(r, prefix) {
  r = r || { name: "", building: "", floor: 1, capacity: 30, type: "lecture", equipment: "" };
  return '<div class="grid">' +
    '<div><label for="' + prefix + 'name">' + t("r_name") + ' *</label><input id="' + prefix + 'name" value="' + esc(r.name) + '" placeholder="' + t("r_name_ph") + '"></div>' +
    '<div><label for="' + prefix + 'b">' + t("r_building") + ' *</label><input id="' + prefix + 'b" list="' + prefix + 'bl" value="' + esc(r.building) + '" placeholder="' + t("r_building_ph") + '"><datalist id="' + prefix + 'bl">' +
      [...new Set(rooms.map(x => x.building))].map(b => '<option value="' + esc(b) + '">').join("") + '</datalist></div>' +
    '<div><label for="' + prefix + 'f">' + t("r_floor") + '</label><input id="' + prefix + 'f" type="number" value="' + r.floor + '"></div>' +
    '<div><label for="' + prefix + 'c">' + t("r_cap") + ' *</label><input id="' + prefix + 'c" type="number" min="1" value="' + r.capacity + '"></div>' +
    '<div><label for="' + prefix + 't">' + t("r_type") + ' *</label><select id="' + prefix + 't">' + TYPE_KEYS.map(k => '<option value="' + k + '"' + (r.type === k ? " selected" : "") + '>' + typeName(k) + '</option>').join("") + '</select></div>' +
    '<div><label for="' + prefix + 'e">' + t("r_eq") + '</label><input id="' + prefix + 'e" value="' + esc(r.equipment) + '" placeholder="' + t("r_eq_ph") + '"></div>' +
  '</div>';
}
function readRoomForm(prefix) {
  const g = id => $(prefix + id).value;
  return { name: g("name"), building: g("b"), floor: g("f"), capacity: g("c"), type: g("t"), equipment: g("e") };
}

function editRoom(id) {
  const r = rooms.find(x => x.id === id);
  openModal(t("edit_room") + " · " + r.name,
    '<form id="fe" novalidate>' + roomFormHTML(r, "e_") +
    '<div class="msg" id="e_m"></div><div class="row end"><button class="btn ghost" type="button" id="e_cancel">' + t("close") + '</button><button class="btn" type="submit">' + t("save") + '</button></div></form>');
  $("e_cancel").onclick = closeModal;
  $("fe").addEventListener("submit", async e => {
    e.preventDefault();
    const res = await api("/rooms/" + id, { method: "PUT", body: readRoomForm("e_") });
    if (res.ok) { closeModal(); toast(t("room_saved")); loadData(); }
    else { const m = $("e_m"); m.className = "msg err"; m.textContent = errText(res.data); }
  });
}

// =====================================================================
//                     РАСПИСАНИЕ (таймлайн по дню)
// =====================================================================
function pos(tm) { const p = tm.split(":"); return ((Number(p[0]) * 60 + Number(p[1])) - 480) / 840 * 100; }

function viewSchedule() {
  const f = F.schedule;
  view.innerHTML =
  '<div class="panel toolbar">' +
    '<div class="day-nav"><button class="icon-btn" id="s_prev" type="button" aria-label="-1">' + icon("left") + '</button>' +
      '<div><label for="s_d">' + t("date") + '</label><input id="s_d" type="date" value="' + f.date + '"></div>' +
      '<button class="icon-btn" id="s_next" type="button" aria-label="+1">' + icon("right") + '</button>' +
      '<button class="btn ghost" id="s_today" type="button">' + t("today_lbl") + '</button></div>' +
    '<div><label for="s_b">' + t("building") + '</label><select id="s_b"><option value="all">' + t("all_buildings") + '</option>' + buildingOptions(f.building) + '</select></div>' +
    '<div class="legend"><span><i class="sw busy"></i>' + t("legend_busy") + '</span><span><i class="sw free"></i>' + t("legend_free") + '</span><span><i class="sw now"></i>' + t("now_line") + '</span></div>' +
  '</div><div class="panel scroll" id="s_res"></div>';
  const upd = () => { f.date = $("s_d").value || today(); f.building = $("s_b").value; updateSchedule(); };
  ["s_d", "s_b"].forEach(id => $(id).addEventListener("input", upd));
  $("s_prev").onclick = () => { $("s_d").value = addDays($("s_d").value || today(), -1); upd(); };
  $("s_next").onclick = () => { $("s_d").value = addDays($("s_d").value || today(), 1); upd(); };
  $("s_today").onclick = () => { $("s_d").value = today(); upd(); };
  updateSchedule();
}

function updateSchedule() {
  const f = F.schedule;
  const list = rooms.filter(r => f.building === "all" || r.building === f.building);
  if (!list.length) { $("s_res").innerHTML = '<div class="empty">' + t("no_rooms") + '</div>'; return; }
  let axis = "";
  for (let h = 8; h < 22; h++) axis += "<span>" + pad(h) + ":00</span>";
  const nt = nowTime();
  const nowPos = f.date === today() && nt >= OPEN && nt < CLOSE ? pos(nt) : null;
  let h = '<div class="tl"><div class="tl-row"><div></div><div class="tl-axis">' + axis + '</div></div>';
  list.forEach(r => {
    const blocks = bookings.filter(b => b.status === "active" && b.room_id === r.id && b.booking_date === f.date).map(b => {
      const l = pos(b.start_time), w = pos(b.end_time) - l;
      const mine = b.user_id === user.id;
      return '<div class="tl-block' + (mine ? " mine" : "") + '" style="left:' + l + '%;width:' + w + '%" title="' + esc(b.start_time + "–" + b.end_time + " · " + b.booked_by + " · " + b.purpose) + '">' +
        '<b>' + b.start_time + '</b> ' + esc(b.booked_by) + '</div>';
    }).join("");
    h += '<div class="tl-row"><div class="tl-name">' + esc(r.name) + '<small>' + esc(r.building) + ' · ' + r.capacity + ' ' + t("seats") + '</small></div>' +
      '<div class="tl-track" data-room="' + r.id + '">' + blocks + (nowPos !== null ? '<div class="tl-now" style="left:' + nowPos + '%"></div>' : "") + '</div></div>';
  });
  h += '</div>';
  $("s_res").innerHTML = h;
  // клик по пустому месту дорожки -> бронь этой аудитории на этот день
  $("s_res").querySelectorAll(".tl-track").forEach(tr => tr.addEventListener("click", e => {
    if (e.target.closest(".tl-block")) return;
    const rect = tr.getBoundingClientRect();
    let mins = 480 + Math.floor(((e.clientX - rect.left) / rect.width) * 840 / 30) * 30;
    mins = Math.min(mins, 20 * 60 + 30);
    const s = pad(Math.floor(mins / 60)) + ":" + pad(mins % 60), en = pad(Math.floor((mins + 90) / 60)) + ":" + pad((mins + 90) % 60);
    preset = { room_id: Number(tr.dataset.room), date: f.date, start: s, end: en > CLOSE ? CLOSE : en };
    tab = "book"; render();
  }));
}

// =====================================================================
//               БРОНИРОВАНИЯ: список, поиск, фильтры, экспорт
// =====================================================================
function isPast(b) { return b.booking_date < today() || (b.booking_date === today() && b.end_time <= nowTime()); }
function canCancel(b) { return b.status === "active" && !isPast(b) && (isAdmin() || b.user_id === user.id); }

function filteredBookings() {
  const f = F.bookings, q = f.q.trim().toLowerCase();
  return bookings.filter(b => {
    if (f.room !== "all" && String(b.room_id) !== f.room) return false;
    if (f.status !== "all" && b.status !== f.status) return false;
    if (f.date && b.booking_date !== f.date) return false;
    if (f.upcoming && isPast(b)) return false;
    if (f.mine && b.user_id !== user.id) return false;
    if (q && (b.booked_by + " " + b.purpose + " " + b.room).toLowerCase().indexOf(q) === -1) return false;
    return true;
  });
}

function viewBookings() {
  const f = F.bookings;
  view.innerHTML =
  '<div class="panel">' +
    '<div class="toolbar">' +
      '<div class="grow"><label for="b_q">' + t("search") + '</label><input id="b_q" type="search" value="' + esc(f.q) + '" placeholder="' + t("search_book_ph") + '"></div>' +
      '<div><label for="b_r">' + t("col_room") + '</label><select id="b_r"><option value="all">' + t("all") + '</option>' +
        rooms.map(r => '<option value="' + r.id + '"' + (f.room === String(r.id) ? " selected" : "") + '>' + esc(r.name) + '</option>').join("") + '</select></div>' +
      '<div><label for="b_s">' + t("status") + '</label><select id="b_s">' +
        [["active", "st_active"], ["cancelled", "st_cancelled"], ["all", "all"]].map(([v, k]) => '<option value="' + v + '"' + (f.status === v ? " selected" : "") + '>' + t(k) + '</option>').join("") + '</select></div>' +
      '<div><label for="b_d">' + t("date") + '</label><input id="b_d" type="date" value="' + f.date + '"></div>' +
    '</div>' +
    '<div class="toolbar sub">' +
      '<div><label class="check"><input type="checkbox" id="b_u"' + (f.upcoming ? " checked" : "") + '> ' + t("only_upcoming") + '</label></div>' +
      '<div><label class="check"><input type="checkbox" id="b_m"' + (f.mine ? " checked" : "") + '> ' + t("only_mine") + '</label></div>' +
      '<div class="spacer"></div>' +
      '<button class="btn ghost" id="b_csv" type="button">' + icon("download", 16) + ' ' + t("export_csv") + '</button>' +
    '</div>' +
  '</div><div class="panel scroll" id="b_res"></div>';
  ["b_q", "b_r", "b_s", "b_d", "b_u", "b_m"].forEach(id => $(id).addEventListener("input", () => {
    f.q = $("b_q").value; f.room = $("b_r").value; f.status = $("b_s").value; f.date = $("b_d").value;
    f.upcoming = $("b_u").checked; f.mine = $("b_m").checked;
    PAGE.bookings = 1;
    updateBookings();
  }));
  $("b_csv").onclick = exportCSV;
  updateBookings();
}

function updateBookings() {
  const rows = filteredBookings();
  const pg = paginate(rows, "bookings");
  let h = '<div class="count">' + t("found_bookings") + ': <b>' + rows.length + '</b></div>';
  if (!rows.length) {
    h += '<div class="empty"><div class="empty-ico">' + icon("bookings", 36) + '</div>' + t("no_bookings") + '</div>';
  } else {
    h += '<table><thead><tr><th>' + t("col_date") + '</th><th>' + t("col_time") + '</th><th>' + t("col_room") + '</th><th>' + t("col_who") + '</th><th>' + t("col_purpose") + '</th><th>' + t("col_people") + '</th><th>' + t("col_status") + '</th><th>' + t("col_action") + '</th></tr></thead><tbody>';
    pg.slice.forEach(b => {
      const mine = b.user_id === user.id;
      h += '<tr' + (isPast(b) ? ' class="past"' : '') + '><td>' + fmtDate(b.booking_date) + '</td><td class="nowrap">' + b.start_time + ' – ' + b.end_time + '</td>' +
        '<td><span class="tag">' + esc(b.room) + '</span></td><td><b>' + esc(b.booked_by) + '</b>' + (mine ? ' <span class="tag mine-tag">' + t("mine") + '</span>' : '') + '</td><td>' + esc(b.purpose) + '</td><td>' + b.attendees + '</td>' +
        '<td>' + (b.status === "active" ? '<span class="tag ok">' + t("active") + '</span>' : '<span class="tag off">' + t("cancelled") + '</span>') + '</td>' +
        '<td>' + (canCancel(b) ? '<button class="btn btn-sm ghost danger-text" data-cancel="' + b.id + '">' + t("cancel") + '</button>' : '<span class="mute">—</span>') + '</td></tr>';
    });
    h += '</tbody></table>' + pagerHTML(pg, "bookings");
  }
  const box = $("b_res");
  box.innerHTML = h;
  box.querySelectorAll("[data-cancel]").forEach(b => b.onclick = () => cancelBooking(Number(b.dataset.cancel)));
  bindPager(box, "bookings", updateBookings);
}

async function cancelBooking(id) {
  if (!(await confirmBox(t("confirm_cancel")))) return;
  const res = await api("/bookings/" + id + "/cancel", { method: "PUT" });
  if (res.ok) { toast(t("cancelled")); loadData(); } else toast(errText(res.data), "err");
}

function exportCSV() {
  const rows = filteredBookings();
  const head = [t("col_date"), t("f_start"), t("f_end"), t("col_room"), t("col_who"), t("col_purpose"), t("col_people"), t("col_status")];
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  const lines = [head.map(q).join(";")].concat(rows.map(b =>
    [fmtDate(b.booking_date), b.start_time, b.end_time, b.room, b.booked_by, b.purpose, b.attendees, b.status === "active" ? t("active") : t("cancelled")].map(q).join(";")));
  const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "bookings.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

// =====================================================================
//                          ФОРМА БРОНИРОВАНИЯ
// =====================================================================
function viewBook() {
  const p = preset || {};
  view.innerHTML =
  '<div class="panel"><form id="fb" novalidate><div class="grid">' +
    '<div><label for="k_room">' + t("f_room") + ' *</label><select id="k_room">' +
      rooms.map(r => '<option value="' + r.id + '"' + (p.room_id === r.id ? " selected" : "") + '>' + esc(r.name) + ' — ' + esc(r.building) + ' (' + r.capacity + ' ' + t("seats") + ')</option>').join("") + '</select></div>' +
    '<div><label for="k_date">' + t("f_date") + ' *</label><input id="k_date" type="date" min="' + today() + '" value="' + (p.date || today()) + '"></div>' +
    '<div><label for="k_start">' + t("f_start") + ' *</label><input id="k_start" type="time" min="' + OPEN + '" max="' + CLOSE + '" step="1800" value="' + (p.start || "09:00") + '"></div>' +
    '<div><label for="k_end">' + t("f_end") + ' *</label><input id="k_end" type="time" min="' + OPEN + '" max="' + CLOSE + '" step="1800" value="' + (p.end || "10:30") + '"></div>' +
    '<div><label for="k_who">' + t("f_who") + ' *</label><input id="k_who" value="' + esc(p.who || user.full_name) + '" placeholder="' + t("name_ph") + '"></div>' +
    '<div><label for="k_n">' + t("f_people") + ' *</label><input id="k_n" type="number" min="1" value="' + (p.n || 10) + '"></div>' +
    '<div style="grid-column:1/-1"><label for="k_why">' + t("f_purpose") + ' *</label><input id="k_why" placeholder="' + t("purpose_ph") + '"></div>' +
  '</div>' +
  '<div class="day-strip" id="k_strip"></div>' +
  '<div class="slots" id="k_slots"></div>' +
  '<div class="row"><button class="btn" type="submit" id="k_btn">' + t("book_btn") + '</button></div>' +
  '<div class="msg" id="k_m" role="status"></div></form>' +
  '<p class="note">' + t("book_note", { open: OPEN, close: CLOSE }) + '</p></div>';

  const g = $;
  const m = g("k_m");
  function show(txt, c) { m.className = "msg " + c; m.textContent = txt; }
  if (lastBookMsg) { show(lastBookMsg, "ok"); lastBookMsg = null; }

  // мини-таймлайн выбранного дня + выбранный интервал
  function slots() {
    const rid = Number(g("k_room").value), date = g("k_date").value;
    const list = bookings.filter(b => b.status === "active" && b.room_id === rid && b.booking_date === date).sort((a, b) => a.start_time.localeCompare(b.start_time));
    g("k_slots").innerHTML = list.length
      ? t("busy_day") + ' ' + list.map(b => '<span class="tag warn">' + b.start_time + '–' + b.end_time + '</span>').join("")
      : t("free_day");
    const s = g("k_start").value, en = g("k_end").value;
    let strip = list.map(b => '<div class="ds-busy" style="left:' + pos(b.start_time) + '%;width:' + (pos(b.end_time) - pos(b.start_time)) + '%"></div>').join("");
    if (s && en && s < en && s >= OPEN && en <= CLOSE) {
      const clash = !isFree(rid, date, s, en);
      strip += '<div class="ds-sel' + (clash ? " bad" : "") + '" style="left:' + pos(s) + '%;width:' + (pos(en) - pos(s)) + '%"></div>';
    }
    let ticks = "";
    for (let h = 8; h <= 22; h += 2) ticks += '<span style="left:' + pos(pad(h) + ":00") + '%">' + pad(h) + '</span>';
    g("k_strip").innerHTML = '<div class="ds-track">' + strip + '</div><div class="ds-ticks">' + ticks + '</div>';
  }
  ["k_room", "k_date", "k_start", "k_end"].forEach(id => g(id).addEventListener("input", slots));
  slots();

  g("fb").addEventListener("submit", async e => {
    e.preventDefault();
    const rid = Number(g("k_room").value), room = rooms.find(r => r.id === rid);
    const date = g("k_date").value, s = g("k_start").value, en = g("k_end").value;
    const who = g("k_who").value.trim(), why = g("k_why").value.trim(), n = Number(g("k_n").value);

    if (!room || !date || !s || !en || !who || !why || !n) return show(t("err_fill_all"), "err");
    if (s >= en) return show(t("err_end_after_start"), "err");
    if (s < OPEN || en > CLOSE) return show(t("err_work_hours", { open: OPEN, close: CLOSE }), "err");
    if (date < today() || (date === today() && s < nowTime())) return show(t("err_past_time"), "err");
    if (n > room.capacity) return show(t("err_capacity", { room: room.name, cap: room.capacity }), "err");
    if (!isFree(rid, date, s, en)) return show(t("busy_slot"), "err");

    g("k_btn").disabled = true;
    const res = await api("/bookings", { method: "POST", body: { room_id: rid, booked_by: who, purpose: why, attendees: n, booking_date: date, start_time: s, end_time: en } });
    g("k_btn").disabled = false;
    if (res.ok) {
      lastBookMsg = t("booked_ok", { room: room.name, date: fmtDate(date), s, e: en });
      toast(lastBookMsg);
      preset = { room_id: rid, date, start: s, end: en, who, n };
      tab = "book";
      await loadData();
    } else {
      show(errText(res.data), "err");
    }
  });
}

// =====================================================================
//                     ДОБАВЛЕНИЕ АУДИТОРИИ (админ)
// =====================================================================
function viewAdd() {
  view.innerHTML =
  '<div class="panel"><form id="fa" novalidate>' + roomFormHTML(null, "a_") +
  '<div class="row"><button class="btn" type="submit">' + t("add_room") + '</button></div>' +
  '<div class="msg" id="a_m"></div></form></div>';

  $("fa").addEventListener("submit", async e => {
    e.preventDefault();
    const res = await api("/rooms", { method: "POST", body: readRoomForm("a_") });
    if (res.ok) {
      toast(t("room_added"));
      await loadData();
      const m2 = $("a_m"); if (m2) { m2.className = "msg ok"; m2.textContent = t("room_added"); }
    } else {
      const m = $("a_m"); m.className = "msg err"; m.textContent = errText(res.data);
    }
  });
}

// =====================================================================
//                       ПОЛЬЗОВАТЕЛИ (админ)
// =====================================================================
function viewUsers() {
  view.innerHTML = '<div class="panel"><div class="toolbar"><div class="grow"><label for="u_q">' + t("search") + '</label><input id="u_q" type="search" placeholder="' + t("col_name") + ', email..."></div></div></div><div class="panel scroll" id="u_res"></div>';
  $("u_q").addEventListener("input", () => { PAGE.users = 1; updateUsers(); });
  updateUsers();
}
function updateUsers() {
  const q = ($("u_q").value || "").trim().toLowerCase();
  const rows = users.filter(u => !q || (u.full_name + " " + u.email + " " + u.phone).toLowerCase().includes(q));
  const pg = paginate(rows, "users");
  let h = '<div class="count">' + t("found_users") + ': <b>' + rows.length + '</b></div>';
  h += '<table><thead><tr><th>' + t("col_name") + '</th><th>' + t("col_email") + '</th><th>' + t("col_phone") + '</th><th>' + t("col_role") + '</th><th>' + t("col_bk") + '</th><th>' + t("col_reg") + '</th><th>' + t("col_action") + '</th></tr></thead><tbody>';
  pg.slice.forEach(u => {
    const me = u.id === user.id;
    h += '<tr><td><div class="u-cell"><span class="avatar sm">' + esc(initials(u.full_name)) + '</span><b>' + esc(u.full_name) + '</b>' + (me ? ' <span class="tag mine-tag">' + t("you") + '</span>' : '') + '</div></td>' +
      '<td>' + esc(u.email) + '</td><td>' + esc(u.phone || "—") + '</td>' +
      '<td><span class="role-pill ' + u.role + '">' + t("role_" + u.role) + '</span></td><td>' + u.bookings + '</td><td>' + fmtDate(u.created_at) + '</td>' +
      '<td class="actions">' + (me ? '<span class="mute">—</span>' :
        '<button class="btn btn-sm ghost" data-role="' + u.id + '" data-to="' + (u.role === "admin" ? "user" : "admin") + '">' + t(u.role === "admin" ? "make_user" : "make_admin") + '</button>' +
        '<button class="btn btn-sm ghost danger-text" data-udel="' + u.id + '">' + t("delete") + '</button>') + '</td></tr>';
  });
  h += '</tbody></table>' + pagerHTML(pg, "users");
  const box = $("u_res");
  box.innerHTML = h;
  box.querySelectorAll("[data-role]").forEach(b => b.onclick = async () => {
    const res = await api("/users/" + b.dataset.role + "/role", { method: "PUT", body: { role: b.dataset.to } });
    if (res.ok) { await loadUsers(); updateUsers(); toast(t("room_saved")); } else toast(errText(res.data), "err");
  });
  box.querySelectorAll("[data-udel]").forEach(b => b.onclick = async () => {
    const u = users.find(x => x.id === Number(b.dataset.udel));
    if (!(await confirmBox(t("confirm_del_user", { name: u.full_name })))) return;
    const res = await api("/users/" + u.id, { method: "DELETE" });
    if (res.ok) { await loadUsers(); updateUsers(); toast(t("delete") + ": " + u.full_name); } else toast(errText(res.data), "err");
  });
  bindPager(box, "users", updateUsers);
}

// =====================================================================
//                         АНАЛИТИКА И ДИАГРАММЫ
// =====================================================================
const CHARTS = ["rooms", "types", "days", "hours"];
const chartMode = { rooms: "chart", types: "chart", days: "chart", hours: "chart" };

async function viewAnalytics() {
  const f = F.analytics;
  view.innerHTML =
  '<div class="panel toolbar">' +
    '<div><label>' + t("period") + '</label><div class="chips" id="an_chips">' +
      [["p7", 7], ["p14", 14], ["p30", 30]].map(([k]) => '<button type="button" class="chip" data-p="' + k + '" aria-pressed="' + (f.preset === k) + '">' + t(k) + '</button>').join("") +
    '</div></div>' +
    '<div><label for="an_from">' + t("from") + '</label><input id="an_from" type="date" value="' + f.from + '"></div>' +
    '<div><label for="an_to">' + t("to") + '</label><input id="an_to" type="date" value="' + f.to + '"></div>' +
    '<div class="spacer"></div>' +
    '<button class="btn" id="an_all" type="button">' + icon("expand", 16) + ' ' + t("open_window") + '</button>' +
  '</div>' +
  '<div class="kpis" id="an_kpi"><div class="empty">' + t("loading") + '</div></div>' +
  '<div class="charts" id="an_charts"></div>';

  $("an_chips").querySelectorAll("[data-p]").forEach(b => b.onclick = () => {
    const n = { p7: 7, p14: 14, p30: 30 }[b.dataset.p];
    f.preset = b.dataset.p; f.from = addDays(today(), -(n - 1)); f.to = addDays(today(), 7);
    viewAnalytics();
  });
  ["an_from", "an_to"].forEach(id => $(id).addEventListener("change", () => {
    if (!$("an_from").value || !$("an_to").value) return;
    f.from = $("an_from").value; f.to = $("an_to").value; f.preset = "custom";
    viewAnalytics();
  }));
  $("an_all").onclick = openAllCharts;

  const r = await api("/stats?from=" + f.from + "&to=" + f.to);
  if (tab !== "analytics") return;
  if (!r.ok) { $("an_kpi").innerHTML = '<div class="msg err">' + esc(errText(r.data)) + '</div>'; return; }
  stats = r.data;
  renderKpis();
  $("an_charts").innerHTML = CHARTS.map(k => chartCardHTML(k, false)).join("");
  bindChartCards($("an_charts"));
  drawAllCharts($("an_charts"));
}

function renderKpis() {
  const T = stats.totals, total = Number(T.total) || 0, cancelled = Number(T.cancelled) || 0;
  const k = (lbl, val, sub) => '<div class="kpi"><div class="lbl">' + lbl + '</div><div class="val">' + val + '</div>' + (sub ? '<div class="kpi-sub">' + sub + '</div>' : '') + '</div>';
  $("an_kpi").innerHTML =
    k(t("k_total"), total, fmtDate(stats.from) + " – " + fmtDate(stats.to)) +
    k(t("k_active"), Number(T.active) || 0) +
    k(t("k_cancel"), (total ? Math.round(cancelled / total * 100) : 0) + "%", cancelled + " / " + total) +
    k(t("k_hours"), fmtNum(Number(T.hours)) + " " + t("h_short")) +
    k(t("k_avg"), fmtNum(Number(T.avg_hours)) + " " + t("h_short")) +
    k(t("k_users"), Number(T.users) || 0);
}

function chartCardHTML(key, big) {
  const legend = key === "days"
    ? '<div class="ch-legend"><span><i class="sw" style="background:' + CH.primary + '"></i>' + t("past") + '</span><span><i class="sw" style="background:' + CH.primarySoft + '"></i>' + t("planned") + '</span><span><i class="sw round" style="background:#f59e0b"></i>' + t("today_lbl") + '</span></div>'
    : "";
  return '<div class="chart-card' + ((key === "days" || key === "hours") && !big ? " span2" : "") + '" data-chart="' + key + '">' +
    '<div class="ch-head"><div><h4>' + t("ch_" + key) + '</h4><p>' + t("ch_" + key + "_sub") + '</p></div>' +
    '<div class="ch-tools"><button class="chip sm" data-mode type="button" aria-pressed="' + (chartMode[key] === "table") + '">' + (chartMode[key] === "table" ? t("chart") : t("table")) + '</button>' +
    (big ? "" : '<button class="icon-btn" data-expand type="button" title="' + t("expand") + '" aria-label="' + t("expand") + '">' + icon("expand", 16) + '</button>') + '</div></div>' +
    legend + '<div class="ch-body"></div></div>';
}

function bindChartCards(root) {
  root.querySelectorAll(".chart-card").forEach(card => {
    const key = card.dataset.chart;
    card.querySelector("[data-mode]").onclick = () => {
      chartMode[key] = chartMode[key] === "table" ? "chart" : "table";
      const b = card.querySelector("[data-mode]");
      b.textContent = chartMode[key] === "table" ? t("chart") : t("table");
      b.setAttribute("aria-pressed", chartMode[key] === "table");
      drawChart(card);
    };
    const ex = card.querySelector("[data-expand]");
    if (ex) ex.onclick = () => openChart(key);
  });
}

function drawAllCharts(root) { root.querySelectorAll(".chart-card").forEach(drawChart); }

function drawChart(card) {
  const key = card.dataset.chart, body = card.querySelector(".ch-body");
  const width = Math.max(260, Math.floor(body.clientWidth || 500));
  const big = !!card.closest(".modal");
  body.innerHTML = chartHTML(key, width, big);
}

function chartHTML(key, width, big) {
  const S = stats;
  const table = chartMode[key] === "table";
  if (key === "rooms") {
    const items = S.byRoom.map(r => ({ label: r.name, value: Number(r.hours), tip: r.name + " · " + typeName(r.type) + "\n" + r.count + " " + t("bookings_n") + " · " + fmtNum(Number(r.hours)) + " " + t("hours_n") }));
    if (!items.some(i => i.value > 0)) return '<div class="empty">' + t("no_data") + '</div>';
    if (table) return chartTable([t("col_room"), t("col_type"), t("k_total"), t("k_hours")], S.byRoom.map(r => [r.name, typeName(r.type), r.count, fmtNum(Number(r.hours))]));
    return chartHBar(items, width);
  }
  if (key === "types") {
    const total = S.byType.reduce((a, x) => a + Number(x.count), 0);
    if (!total) return '<div class="empty">' + t("no_data") + '</div>';
    const items = TYPE_KEYS.map((k, i) => {
      const c = Number((S.byType.find(x => x.type === k) || {}).count || 0);
      const pct = Math.round(c / total * 100);
      return { key: k, label: typeName(k), value: c, pct, color: CH.cat[i], tip: typeName(k) + "\n" + c + " " + t("bookings_n") + " · " + pct + "%" };
    });
    if (table) return chartTable([t("col_type"), t("k_total"), "%"], items.map(i => [i.label, i.value, i.pct + "%"]));
    const size = big ? Math.min(340, width * 0.5) : Math.min(210, width * 0.48);
    return '<div class="donut-wrap">' + chartDonut(items, Math.round(size), t("bookings_n")) +
      '<ul class="donut-legend">' + items.map(i => '<li><i class="sw" style="background:' + i.color + '"></i><span>' + esc(i.label) + '</span><b>' + i.value + '</b><em>' + i.pct + '%</em></li>').join("") + '</ul></div>';
  }
  if (key === "days") {
    const map = {}; S.byDay.forEach(d => { map[String(d.day).slice(0, 10)] = Number(d.count); });
    const items = [];
    for (let d = S.from; d <= S.to; d = addDays(d, 1)) {
      const v = map[d] || 0;
      items.push({ label: d.slice(8, 10) + "." + d.slice(5, 7), value: v, soft: d > today(), mark: d === today(), tip: fmtDate(d) + (d === today() ? " · " + t("today_lbl") : "") + "\n" + v + " " + t("bookings_n") });
      if (items.length > 120) break;
    }
    if (table) return chartTable([t("col_date"), t("k_total")], items.filter(i => i.value).map(i => [i.tip.split("\n")[0], i.value]));
    if (!items.some(i => i.value)) return '<div class="empty">' + t("no_data") + '</div>';
    return chartColumns(items, width, { height: big ? 360 : 240 });
  }
  if (key === "hours") {
    const map = {}; S.byHour.forEach(h => { map[Number(h.hour)] = Number(h.count); });
    const items = [];
    for (let h = 8; h < 22; h++) items.push({ label: pad(h), value: map[h] || 0, tip: pad(h) + ":00–" + pad(h) + ":59\n" + (map[h] || 0) + " " + t("bookings_n") });
    if (table) return chartTable([t("col_time"), t("k_total")], items.map(i => [i.label + ":00", i.value]));
    if (!items.some(i => i.value)) return '<div class="empty">' + t("no_data") + '</div>';
    return chartColumns(items, width, { height: big ? 360 : 220 });
  }
  return "";
}

// Одна диаграмма — в отдельном окне
function openChart(key) {
  openModal(t("ch_" + key), '<div class="modal-charts single">' + chartCardHTML(key, true) + '</div>', { wide: true });
  const root = $("modal-body");
  bindChartCards(root);
  requestAnimationFrame(() => drawAllCharts(root));
}
// Все диаграммы — в отдельном окне
function openAllCharts() {
  if (!stats) return;
  openModal(t("tab_analytics") + " · " + fmtDate(stats.from) + " – " + fmtDate(stats.to),
    '<div class="modal-charts">' + CHARTS.map(k => chartCardHTML(k, true)).join("") + '</div>', { wide: true });
  const root = $("modal-body");
  bindChartCards(root);
  requestAnimationFrame(() => drawAllCharts(root));
}

let resizeT;
window.addEventListener("resize", () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (!stats) return;
    if (!$("modal").hidden) drawAllCharts($("modal-body"));
    if (tab === "analytics" && $("an_charts")) drawAllCharts($("an_charts"));
  }, 150);
});

// =====================================================================
//                                СТАРТ
// =====================================================================
(async function boot() {
  tickClock();
  if (!token) return renderAuth();
  const r = await api("/auth/me");
  if (r.ok) { user = r.data.user; startApp(); }
  else if (r.status === 0) { renderAuth(); const m = $("au_msg"); if (m) { m.className = "msg err"; m.textContent = t("server_down"); } }
  else logoutLocal();
})();
