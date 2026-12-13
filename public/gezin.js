/* Thuis Dashboard – tabblad Gezin
 * Agenda (Google + afval), taken met punten en goedkeuring, routines, weekmenu, lijsten,
 * profielpagina's, de game-pagina van Joost, nieuw item, instellingen en pincode.
 */
(function () {
  'use strict';

  const G = {
    fam: null, agenda: [], agendaErrors: [], view: 'home', person: 'erik', who: 'all', part: null, listId: null,
    profileView: 'week', school: null, post: null, modal: null, form: {}, check: null, win: '', lastHtml: '', lastModal: '', busy: false,
  };
  let pinToken = null;
  try { pinToken = sessionStorage.getItem('td-pin'); } catch (e) { /* geen opslag */ }

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TZ = 'Europe/Amsterdam';
  const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const dayLabel = (d) => {
    const t = todayStr();
    if (d === t) return 'Vandaag';
    if (d === addDays(t, 1)) return 'Morgen';
    const s = new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const timeOf = (iso) => (iso && iso.length > 10 ? new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '');
  const dateOf = (iso) => (iso && iso.length > 10 ? new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)) : iso);

  const EXTRA = { samen: { id: 'samen', name: 'Samen', color: '#DC2626' }, afval: { id: 'afval', name: 'Afval', color: '#6B7280' } };
  const prof = (id) => (G.fam && G.fam.profiles.find((p) => p.id === id)) || EXTRA[id] || { id, name: id, color: '#6B7280' };
  const initial = (p) => (p.name || '?').charAt(0).toUpperCase();

  const ICONS = {
    star: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z',
    bed: 'M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 14h18M3 18v2M21 18v2M7 10V7h4v3',
    plate: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    dog: 'M5 10l-2 4 3 1M19 10l2 4-3 1M6 8c1-3 3-4 6-4s5 1 6 4v7a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4zM10 12h.01M14 12h.01M11 15h2',
    tooth: 'M7 3c-2 0-3 2-3 4 0 4 2 5 2 9 0 2 1 5 2 5s1-3 2-5h4c1 2 1 5 2 5s2-3 2-5c0-4 2-5 2-9 0-2-1-4-3-4-2 0-3 1-5 1S9 3 7 3z',
    bag: 'M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2',
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h7',
    ball: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
    cart: 'M3 4h2l2 12h11l2-8H6M9 20h.01M17 20h.01',
    shirt: 'M8 3l-5 3 2 4 2-1v12h10V9l2 1 2-4-5-3a4 4 0 0 1-8 0z',
    broom: 'M14 4l6 6M12 6l6 6-4 4-6-6zM8 10l-5 9 9-5',
    sunrise: 'M12 3v3M5 9l1.5 1.5M19 9l-1.5 1.5M3 17h18M7 17a5 5 0 0 1 10 0M8 21h8',
    flame: 'M12 3c1 4 5 6 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3-1-3 0-6 1-9z',
    trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M10 17h4',
    crown: 'M3 18h18M4 8l4 4 4-7 4 7 4-4-2 10H6z',
  };
  const icon = (k, size = 18, sw = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[k] || ICONS.star}"/></svg>`;
  const ICON_GEAR = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  const ICON_BACK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
  const CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';

  function toast(msg) { if (window.tdToast) window.tdToast(msg); }

  async function api(method, url, body, { pin = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (pinToken) headers['x-pin-token'] = pinToken;
    const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.error === 'Pincode nodig') {
      // Pincode vragen en daarna dezelfde actie opnieuw doen
      await askPin();
      return api(method, url, body, { pin });
    }
    if (!res.ok) throw new Error(data.error || `Fout ${res.status}`);
    return data;
  }

  // ---------- gegevens ----------
  async function load() {
    try {
      const t = todayStr();
      const [fam, ag] = await Promise.all([
        api('GET', `/api/family?date=${t}`),
        api('GET', `/api/agenda?from=${t}&to=${addDays(t, 13)}`).catch((e) => ({ events: [], errors: [e.message] })),
      ]);
      G.fam = fam;
      try { G.school = await api('GET', '/api/school'); } catch (e) { /* geen school */ }
      G.agenda = ag.events || [];
      G.agendaErrors = ag.errors || [];
      if (!G.listId && fam.lists[0]) G.listId = fam.lists[0].id;
      if (!G.part) G.part = new Date().getHours() < 13 ? 'ochtend' : 'avond';
    } catch (e) {
      G.loadError = e.message;
    }
    render();
  }
  let famTimer;
  function refreshSoon() { clearTimeout(famTimer); famTimer = setTimeout(load, 250); }

  // ---------- tekenen ----------
  function render() {
    const root = $('#tab-gezin');
    if (!root || root.hidden) return;
    let html;
    if (!G.fam) html = `<div class="card notice"><h2>Gezin</h2><p class="muted">${G.loadError ? esc(G.loadError) : 'Laden…'}</p></div>`;
    else if (G.view === 'joost') html = joostPage();
    else if (G.view === 'profile') html = profilePage();
    else html = homePage();
    if (html !== G.lastHtml) {
      const act = document.activeElement;
      const keep = act && act.id && root.contains(act) ? { id: act.id, s: act.selectionStart, e: act.selectionEnd } : null;
      root.innerHTML = html;
      G.lastHtml = html;
      if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.s, keep.e); } catch (e) { /* */ } } }
    }
    renderModal();
  }

  function avatar(p, size = 44, extra = '') {
    return `<span class="gz-av" style="width:${size}px;height:${size}px;background:${esc(p.color)};font-size:${Math.round(size * 0.4)}px" ${extra}>${esc(initial(p))}</span>`;
  }

  function topRow(title, sub) {
    const people = G.fam.profiles.map((p) => `<button type="button" class="gz-avbtn ${G.view !== 'home' && G.person === p.id ? 'on' : ''}" data-gz="open-person" data-id="${esc(p.id)}" aria-label="Pagina van ${esc(p.name)}">${avatar(p, 44)}</button>`).join('');
    const back = G.view !== 'home' ? `<button type="button" class="btn" data-gz="home">${ICON_BACK} Gezin</button>` : '';
    return `<div class="gz-top">
      <div class="gz-top-l">${back}<div><h2 class="gz-title">${esc(title)}</h2>${sub ? `<span class="muted gz-sub">${esc(sub)}</span>` : ''}</div>
        <button type="button" class="btn primary" data-gz="new">+ Nieuw</button>
        <button type="button" class="btn icon-only" data-gz="settings" aria-label="Instellingen">${ICON_GEAR}</button>
        ${G.fam.settings.pinSet ? '<span class="gz-lock" title="Pincode staat aan" aria-label="Pincode staat aan"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></span>' : ''}
      </div>
      <div class="gz-top-r">${people}</div>
    </div>`;
  }

  // ---- agenda ----
  function eventsFor(filterWho, days) {
    const t = todayStr();
    const out = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(t, i);
      const list = G.agenda.filter((e) => {
        const ed = e.allDay ? e.start : dateOf(e.start);
        const endD = e.allDay ? addDays(e.end || e.start, -1) : dateOf(e.end || e.start);
        const on = e.allDay ? d >= ed && d <= (endD < ed ? ed : endD) : ed === d;
        return on && (filterWho === 'all' || e.who === filterWho);
      });
      if (list.length) out.push({ date: d, list });
    }
    return out;
  }

  function eventRow(e) {
    const p = prof(e.who);
    return `<div class="gz-ev"><span class="gz-bar" style="background:${esc(p.color)}"></span>
      <span class="gz-time">${e.allDay ? (e.who === 'afval' ? icon('trash', 16) : 'Hele dag') : esc(timeOf(e.start))}</span>
      <span class="gz-evt">${esc(e.title)}${e.location ? ` <span class="muted">· ${esc(e.location)}</span>` : ''}</span>
      <span class="muted gz-who">${esc(e.source ? `${e.source} · ${p.name}` : p.name)}</span></div>`;
  }

  function agendaCard(span, filterWho, days, title = 'Agenda') {
    const chips = filterWho === null ? '' : `<div class="gz-chips">${[{ id: 'all', name: 'Iedereen', color: 'var(--muted)' }, ...G.fam.profiles, EXTRA.samen].map((p) => `
      <button type="button" class="gz-chip ${G.who === p.id ? 'on' : ''}" data-gz="who" data-id="${esc(p.id)}" aria-pressed="${G.who === p.id}"><i style="background:${esc(p.color)}"></i>${esc(p.name)}</button>`).join('')}</div>`;
    const groups = eventsFor(filterWho === null ? G.person : G.who, days);
    const cfg = G.fam.settings;
    const noCal = !cfg.keyUploaded || !Object.values(cfg.calendars).some(Boolean);
    let body;
    if (noCal && !G.agenda.length) body = `<div class="empty"><strong>Nog geen agenda's gekoppeld</strong><p class="muted">Ga naar Instellingen (tandwiel) → Agenda's om de Google-agenda's en de afvalkalender te koppelen.</p></div>`;
    else if (!groups.length) body = '<p class="muted">Geen afspraken.</p>';
    else body = groups.map((g) => `<div class="gz-day"><span class="gz-dayl">${esc(dayLabel(g.date))}</span>${g.list.map(eventRow).join('')}</div>`).join('');
    const err = G.agendaErrors.length ? `<p class="err">${esc(G.agendaErrors[0])}</p>` : '';
    return `<section class="card ${span} gz-scroll">
      <div class="card-head"><h2>${esc(title)}</h2><span>Google Agenda · afval</span></div>${chips}${err}${body}</section>`;
  }

  // ---- taken ----
  function taskRow(t, { big = false } = {}) {
    const status = t.status;
    const on = !!status;
    const label = status === 'pending' ? 'Wacht op goedkeuring' : status === 'approved' ? 'Gedaan' : '';
    return `<button type="button" class="gz-task ${on ? 'on' : ''} ${status === 'pending' ? 'pend' : ''} ${big ? 'big' : ''}" data-gz="task" data-id="${esc(t.id)}" aria-pressed="${on}">
      <span class="gz-check">${on ? CHECK : ''}</span>
      <span class="gz-task-t"><span class="gz-task-n">${esc(t.title)}</span>${label ? `<span class="gz-task-s">${label}</span>` : ''}</span>
      ${t.points ? `<span class="gz-pts">+${t.points}</span>` : ''}</button>`;
  }

  function tasksCard(span) {
    const groups = G.fam.profiles.map((p) => ({ p, tasks: G.fam.tasks.filter((t) => t.who === p.id) })).filter((g) => g.tasks.length);
    const total = G.fam.tasks.length;
    const done = G.fam.tasks.filter((t) => t.status).length;
    const goal = G.fam.goals.find((g) => g.who === 'joost');
    const jp = G.fam.points.joost || 0;
    return `<section class="card ${span} gz-scroll">
      <div class="card-head"><h2>Taken vandaag</h2><span>${done} van ${total} klaar</span></div>
      ${groups.map((g) => `<div class="gz-group"><div class="gz-gh"><i style="background:${esc(g.p.color)}"></i>${esc(g.p.name)}<span class="muted">${G.fam.points[g.p.id] || 0} punten</span></div>
        ${g.tasks.map((t) => taskRow(t)).join('')}</div>`).join('') || '<p class="muted">Geen taken vandaag.</p>'}
      ${goal ? `<div class="gz-goal"><div class="gz-goal-h"><strong>Joost spaart voor ${esc(goal.title)}</strong><span>${jp} / ${goal.target}</span></div>
        <span class="gz-prog"><i style="width:${Math.min(100, Math.round((jp / goal.target) * 100))}%"></i></span></div>` : ''}
    </section>`;
  }

  // ---- routine ----
  function routineCard(span) {
    const rs = G.fam.routines.filter((r) => r.part === G.part);
    const tabs = ['ochtend', 'avond'].map((p) => `<button type="button" class="${G.part === p ? 'on' : ''}" data-gz="part" data-id="${p}" aria-pressed="${G.part === p}">${p === 'ochtend' ? 'Ochtend' : 'Avond'}</button>`).join('');
    const body = rs.length ? rs.map((r) => {
      const p = prof(r.who);
      return `<div class="gz-group"><div class="gz-gh"><i style="background:${esc(p.color)}"></i>${esc(r.title)} · ${esc(p.name)}<span class="muted">${r.doneSteps.length}/${r.steps.length}${r.bonus ? ` · bonus ${r.bonus}` : ''}</span></div>
        ${r.steps.map((s, i) => { const on = r.doneSteps.includes(s.id); return `<button type="button" class="gz-step ${on ? 'on' : ''}" data-gz="step" data-id="${esc(r.id)}" data-step="${esc(s.id)}" aria-pressed="${on}"><span class="gz-num">${on ? '✓' : i + 1}</span>${esc(s.title)}</button>`; }).join('')}</div>`;
    }).join('') : '<p class="muted">Geen routine voor dit dagdeel.</p>';
    return `<section class="card ${span} gz-scroll"><div class="card-head"><h2>Routine</h2></div><div class="seg">${tabs}</div>${body}</section>`;
  }

  // ---- weekmenu ----
  function menuCard(span) {
    const t = todayStr();
    return `<section class="card ${span}">
      <div class="card-head"><h2>Weekmenu</h2><span>tik op een dag om te wijzigen</span></div>
      <div class="gz-menu">${G.fam.menu.map((m) => {
        const dow = new Date(`${m.date}T12:00:00Z`).toLocaleDateString('nl-NL', { weekday: 'short', timeZone: 'UTC' });
        return `<button type="button" class="gz-meal ${m.date === t ? 'today' : ''}" data-gz="menu" data-id="${esc(m.date)}">
          <span class="gz-dow">${m.date === t ? 'Vandaag' : esc(dow)}</span>
          <strong>${m.dish ? esc(m.dish) : '<span class="muted">+ gerecht</span>'}</strong>
          <span class="muted">${m.cook ? `Kok: ${esc(prof(m.cook).name)}` : ''}</span></button>`;
      }).join('')}</div></section>`;
  }

  // ---- lijsten ----
  function listsCard(span) {
    const l = G.fam.lists.find((x) => x.id === G.listId) || G.fam.lists[0];
    if (!l) return `<section class="card ${span}"><div class="card-head"><h2>Lijsten</h2></div><p class="muted">Nog geen lijsten.</p></section>`;
    const open = l.items.filter((i) => !i.done).length;
    return `<section class="card ${span} gz-scroll">
      <div class="card-head"><h2>Lijsten</h2><span>${open} open</span></div>
      <div class="gz-chips">${G.fam.lists.map((x) => `<button type="button" class="gz-chip ${x.id === l.id ? 'on' : ''}" data-gz="list" data-id="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
      <form class="gz-add" data-gzform="item"><input id="gz-item" class="field" placeholder="Iets toevoegen aan ${esc(l.name.toLowerCase())}" autocomplete="off" aria-label="Toevoegen"><button type="submit" class="btn">Toevoegen</button></form>
      <div class="gz-items">${l.items.map((i) => `<button type="button" class="gz-item ${i.done ? 'on' : ''}" data-gz="item" data-id="${esc(i.id)}" aria-pressed="${i.done}"><span class="gz-box">${i.done ? CHECK : ''}</span>${esc(i.text)}</button>`).join('') || '<p class="muted">Leeg.</p>'}</div>
      ${l.items.some((i) => i.done) ? '<button type="button" class="linkbtn" data-gz="clear">Afgevinkte wissen</button>' : ''}
    </section>`;
  }

  // ---------- School (Social Schools): berichten van de juf/meester ----------
  const linkify = (t) => esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  const ago = (iso) => {
    const t = Date.parse(iso); if (!t) return '';
    const d = dateOf(iso); const today = todayStr();
    if (d === today) return `vandaag ${timeOf(iso)}`;
    if (d === addDays(today, -1)) return `gisteren ${timeOf(iso)}`;
    return new Date(t).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
  };
  const ssIsNew = (sc, id) => id > (sc.lastSeen || 0) && !(sc.read || []).includes(id);
  function schoolCard(span) {
    const sc = G.school;
    if (!sc) return '';
    if (!sc.connected) {
      return `<section class="card ${span} ss-card">
        <div class="card-head"><h2>School</h2><span>Social Schools</span></div>
        ${sc.needsLogin ? '<p class="gz-small" style="color:#DC2626;margin:0">Inloggen lukte niet meer (wachtwoord gewijzigd?). Log opnieuw in.</p>' : ''}
        <p class="muted gz-small" style="margin:0">Log één keer in met het e-mailadres en wachtwoord van Social Schools. Dit wordt alleen op de NAS bewaard. Inloggen met Google/Microsoft/Apple werkt hier niet.</p>
        <form class="ss-login" data-gzform="ss-login">
          <input id="ss-user" class="field" type="email" placeholder="E-mailadres" autocomplete="username" value="${esc(G.form.ssUser || '')}">
          <input id="ss-pass" class="field" type="password" placeholder="Wachtwoord" autocomplete="current-password">
          <button type="submit" class="btn primary" ${G.busy ? 'disabled' : ''}>${G.busy ? 'Bezig…' : 'Koppelen'}</button>
        </form>
        ${G.ssError ? `<p class="gz-small" style="color:#DC2626;margin:0">${esc(G.ssError)}</p>` : ''}
      </section>`;
    }
    const posts = (sc.posts || []).slice(0, 2); // alleen de laatste twee zijn nog relevant
    const unread = posts.filter((p) => ssIsNew(sc, p.id)).length;
    const rows = posts.map((p) => {
      const isNew = ssIsNew(sc, p.id);
      const imgs = p.media.filter((m) => m.type === 'image' && m.thumb).slice(0, 3);
      const files = p.media.filter((m) => m.type !== 'image').length;
      return `<button type="button" class="ss-post ${isNew ? 'new' : ''}" data-gz="ss-open" data-id="${p.id}">
        <div class="ss-top">${p.groups.map((g) => `<span class="ss-grp" style="--g:${esc(g.color || '#6B7280')}">${esc(g.name)}</span>`).join('')}${p.urgent ? '<span class="ss-urgent">Belangrijk</span>' : ''}${isNew ? '<span class="ss-new">Nieuw</span>' : ''}<span class="ss-when">${esc(ago(p.date))}</span></div>
        <div class="ss-main"><div class="ss-txt"><b>${esc(p.title || '(zonder titel)')}</b><small>${esc(p.author)}</small><p>${esc(p.body.slice(0, 260))}</p></div>
        ${imgs.length ? `<div class="ss-imgs">${imgs.map((m) => `<img src="${esc(m.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join('')}</div>` : ''}</div>
        ${files ? `<small class="muted">${files} bijlage${files > 1 ? 'n' : ''}</small>` : ''}
      </button>`;
    }).join('');
    return `<section class="card ${span} ss-card">
      <div class="card-head"><h2>School ${unread ? `<span class="ss-count">${unread}</span>` : ''}</h2>
        <div class="ss-actions">${unread ? '<button type="button" class="linkbtn" data-gz="ss-seen-all">Alles gelezen</button>' : ''}<span>${esc(sc.school || 'Social Schools')}</span></div></div>
      ${sc.error ? `<p class="gz-small" style="color:#DC2626;margin:0">${esc(sc.error)}</p>` : ''}
      <div class="ss-list">${rows || '<p class="muted">Nog geen berichten opgehaald.</p>'}</div>
      <div class="ss-foot muted gz-small"><span>${sc.fetchedAt ? `Bijgewerkt ${timeOf(new Date(sc.fetchedAt).toISOString())}` : 'Wordt opgehaald…'}</span>
        <span><button type="button" class="linkbtn" data-gz="ss-refresh">Verversen</button> · <button type="button" class="linkbtn" data-gz="ss-logout">Ontkoppelen</button></span></div>
    </section>`;
  }
  function postBody() {
    const p = ((G.school && G.school.posts) || []).find((x) => x.id === G.post);
    if (!p) return head('Bericht', '');
    const imgs = p.media.filter((m) => m.type === 'image');
    const files = p.media.filter((m) => m.type !== 'image');
    return `${head(p.title || 'Bericht', `${esc(p.author)} · ${esc(p.groups.map((g) => g.name).join(', '))} · ${esc(ago(p.date))}`)}
      <div class="ss-body">${linkify(p.body)}</div>
      ${imgs.length ? `<div class="ss-gallery">${imgs.map((m) => `<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(m.thumb || m.url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></a>`).join('')}</div>` : ''}
      ${files.length ? `<div class="ss-files">${files.map((m) => `<a class="btn" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.name || 'Bijlage')}</a>`).join('')}</div>` : ''}`;
  }

  function homePage() {
    const d = new Date().toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
    return `${topRow('Gezin', d.charAt(0).toUpperCase() + d.slice(1))}
    <div class="grid">
      ${agendaCard('s5', G.who, 4)}
      ${tasksCard('s4')}
      ${routineCard('s3')}
      ${menuCard('s8')}
      ${listsCard('s4')}
      ${schoolCard('s12')}
    </div>`;
  }

  // ---------- profielpagina (Erik / Pauline) ----------
  function profilePage() {
    const p = prof(G.person);
    const mine = G.fam.tasks.filter((t) => t.who === p.id);
    const open = mine.filter((t) => !t.status).length;
    const days = G.profileView === 'dag' ? 1 : 7;
    const t = todayStr();
    const meal = G.fam.menu.find((m) => m.date === t) || {};
    const tomorrow = G.fam.menu.find((m) => m.date === addDays(t, 1)) || {};
    const shop = (G.fam.lists[0] && G.fam.lists[0].items.filter((i) => !i.done)) || [];
    const views = ['dag', 'week'].map((v) => `<button type="button" class="${G.profileView === v ? 'on' : ''}" data-gz="pview" data-id="${v}">${v === 'dag' ? 'Dag' : 'Week'}</button>`).join('');
    const groups = eventsFor(p.id, days);
    return `${topRow(`Hoi ${p.name}`, `${open} taken open`)}
    <div class="grid">
      <section class="card s5 gz-scroll">
        <div class="card-head"><h2>Mijn agenda</h2><div class="seg">${views}</div></div>
        ${groups.length ? groups.map((g) => `<div class="gz-day"><span class="gz-dayl">${esc(dayLabel(g.date))}</span>${g.list.map(eventRow).join('')}</div>`).join('') : '<p class="muted">Geen afspraken.</p>'}
      </section>
      <section class="card s4 gz-scroll">
        <div class="card-head"><h2>Mijn taken</h2><span>${G.fam.points[p.id] || 0} punten</span></div>
        ${mine.map((x) => taskRow(x)).join('') || '<p class="muted">Geen taken vandaag.</p>'}
      </section>
      ${approvalsCard('s3')}
      <section class="card s4"><div class="card-head"><h2>Vandaag eten we</h2><span>${meal.cook ? `kok: ${esc(prof(meal.cook).name)}` : ''}</span></div>
        <div class="gz-meal-big"><strong>${meal.dish ? esc(meal.dish) : 'Nog niets gepland'}</strong><span class="muted">${tomorrow.dish ? `Morgen: ${esc(tomorrow.dish)}` : ''}</span></div></section>
      <section class="card s4"><div class="card-head"><h2>Boodschappen</h2><span>${shop.length} te halen</span></div>
        <div class="gz-tags">${shop.slice(0, 14).map((i) => `<span class="gz-tag">${esc(i.text)}</span>`).join('') || '<span class="muted">Niets nodig.</span>'}</div></section>
      ${notesCard('s4')}
    </div>`;
  }

  function approvalsCard(span) {
    const list = G.fam.pending || [];
    return `<section class="card ${span} gz-scroll"><div class="card-head"><h2>Joost wacht op jou</h2><span>${list.length ? `${list.length} te keuren` : 'alles gedaan'}</span></div>
      ${list.length ? '<span class="muted gz-small">Keur goed, dan krijgt hij zijn XP.</span>' : ''}
      ${list.map((a) => `<div class="gz-appr"><div class="gz-appr-h"><strong>${esc(a.title)}</strong><span class="gz-xp">+${a.points} XP</span></div>
        <span class="muted gz-small">${esc(dayLabel(a.date))} · ${esc(prof(a.who).name)}</span>
        <div class="actions2"><button type="button" class="btn primary" data-gz="approve" data-id="${esc(a.id)}" data-date="${esc(a.date)}">Goedkeuren</button>
        <button type="button" class="btn" data-gz="reject" data-id="${esc(a.id)}" data-date="${esc(a.date)}">Nog niet</button></div></div>`).join('')}
    </section>`;
  }

  function notesCard(span) {
    return `<section class="card ${span} gz-scroll"><div class="card-head"><h2>Briefjes</h2><span>voor het hele gezin</span></div>
      ${G.fam.notes.slice(0, 3).map((n) => { const p = prof(n.who); return `<div class="gz-note"><span style="color:${esc(p.color)}" class="gz-note-h">${esc(p.name)} · ${esc(new Date(n.at).toLocaleString('nl-NL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</span><span>${esc(n.text)}</span><button type="button" class="linkbtn" data-gz="note-del" data-id="${esc(n.id)}">Weg</button></div>`; }).join('') || '<p class="muted">Nog geen briefjes.</p>'}
      <form class="gz-add" data-gzform="note"><input id="gz-note" class="field" placeholder="Briefje schrijven" autocomplete="off" aria-label="Briefje"><button type="submit" class="btn">Plaats</button></form>
    </section>`;
  }

  // ---------- pagina van Joost (game-stijl) ----------
  function joostPage() {
    const p = prof('joost');
    const lv = G.fam.levels.joost || { level: 1, rank: 'Rookie', xpInLevel: 0, xpPerLevel: 50 };
    const streak = G.fam.streaks.joost || 0;
    const missions = G.fam.tasks.filter((t) => t.who === 'joost');
    const rs = G.fam.routines.filter((r) => r.who === 'joost' && r.part === G.part);
    const goal = G.fam.goals.find((g) => g.who === 'joost');
    const pts = G.fam.points.joost || 0;
    const pct = goal ? Math.min(1, pts / goal.target) : 0;
    const circ = 2 * Math.PI * 72;
    const t = todayStr();
    const meal = G.fam.menu.find((m) => m.date === t) || {};
    const today = eventsFor('joost', 1)[0];
    const people = G.fam.profiles.map((x) => `<button type="button" class="gz-avbtn ${x.id === 'joost' ? 'on' : ''}" data-gz="open-person" data-id="${esc(x.id)}" aria-label="Pagina van ${esc(x.name)}">${avatar(x, 40)}</button>`).join('');
    return `<div class="jst">
    <header class="jst-head">
      <div class="jst-hex"><svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true"><polygon points="42,3 77,22.5 77,61.5 42,81 7,61.5 7,22.5" fill="#131A26" stroke="#38BDF8" stroke-width="3"/><polygon points="42,13 68,27.5 68,56.5 42,71 16,56.5 16,27.5" fill="none" stroke="#22304A" stroke-width="2"/></svg>
        <span class="hud"><small>LVL</small><b>${lv.level}</b></span></div>
      <div class="jst-name"><h2 class="hud">${esc(p.name)}</h2><span class="hud jst-rank">Rang: ${esc(lv.rank)}${lv.rankNext ? ` · volgende: ${esc(lv.rankNext)}` : ''}</span></div>
      <div class="jst-xp"><div class="jst-xp-h"><span class="hud">XP</span><span class="hud">${lv.xpInLevel} / ${lv.xpPerLevel}</span></div>
        <div class="jst-bar cut-s"><i style="width:${Math.round((lv.xpInLevel / lv.xpPerLevel) * 100)}%"></i></div>
        <span class="jst-mut">Nog ${lv.xpPerLevel - lv.xpInLevel} XP tot level ${lv.level + 1}</span></div>
      <div class="jst-streak cut-s">${icon('flame', 22, 2.2)}<span><b class="hud">${streak} ${streak === 1 ? 'dag' : 'dagen'}</b><small>op rij gehaald</small></span></div>
      <div class="jst-people">${people}<button type="button" class="jst-back cut-s hud" data-gz="home">${ICON_BACK} Gezin</button></div>
    </header>
    <div class="jst-grid">
      <section class="jst-card cut s5">
        <div class="jst-ch"><h3 class="hud">Missies</h3><span class="hud jst-mut">${missions.filter((m) => m.status).length}/${missions.length} voltooid</span></div>
        <div class="jst-win cut-s" style="visibility:${G.win ? 'visible' : 'hidden'}"><b class="hud">Missie voltooid</b><span>${esc(G.win)}</span></div>
        ${missions.map((m) => `<button type="button" class="jst-mission cut-s ${m.status ? 'on' : ''}" data-gz="task" data-id="${esc(m.id)}" aria-pressed="${!!m.status}">
          <span class="jst-ic">${icon(m.icon, 24)}</span>
          <span class="jst-mt"><b>${esc(m.title)}</b><small>${m.status === 'pending' ? 'Wacht op goedkeuring' : m.status === 'approved' ? 'Goedgekeurd' : 'Tik als je klaar bent'}</small></span>
          <span class="hud jst-xpchip">+${m.points} XP</span></button>`).join('') || '<p class="jst-mut">Geen missies vandaag.</p>'}
      </section>
      <section class="jst-card cut s4">
        <div class="jst-ch"><h3 class="hud">${G.part === 'ochtend' ? 'Ochtend-run' : 'Avond-run'}</h3>${rs[0] && rs[0].bonus ? `<span class="hud jst-orange">Bonus +${rs[0].bonus} XP</span>` : ''}</div>
        <div class="jst-tabs">${['ochtend', 'avond'].map((x) => `<button type="button" class="hud cut-s ${G.part === x ? 'on' : ''}" data-gz="part" data-id="${x}">${x === 'ochtend' ? 'Ochtend' : 'Avond'}</button>`).join('')}</div>
        ${rs.map((r) => `<div class="jst-qbar"><i style="width:${Math.round((r.doneSteps.length / r.steps.length) * 100)}%"></i></div>
          ${r.steps.map((s, i) => { const on = r.doneSteps.includes(s.id); return `<button type="button" class="jst-step ${on ? 'on' : ''}" data-gz="step" data-id="${esc(r.id)}" data-step="${esc(s.id)}"><span class="hud">${on ? '✓' : `0${i + 1}`}</span>${esc(s.title)}</button>`; }).join('')}`).join('') || '<p class="jst-mut">Geen routine voor nu.</p>'}
      </section>
      <section class="jst-card cut s3 jst-center">
        <h3 class="hud" style="align-self:flex-start">Beloning</h3>
        ${goal ? `<div class="jst-ring"><svg width="168" height="168" viewBox="0 0 168 168" aria-hidden="true"><circle cx="84" cy="84" r="72" fill="none" stroke="#0B0F17" stroke-width="14"/><circle cx="84" cy="84" r="72" fill="none" stroke="#F97316" stroke-width="14" stroke-dasharray="${(pct * circ).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 84 84)"/></svg>
          <span class="hud"><b>${Math.round(pct * 100)}%</b><small>${pts} / ${goal.target} punten</small></span></div>
          <b class="jst-goal">${esc(goal.title)}</b><span class="jst-mut" style="text-align:center">${pts >= goal.target ? 'Gehaald! Vraag papa of mama om hem in te wisselen.' : `Nog ${goal.target - pts} punten.`}</span>`
        : `<p class="jst-mut" style="text-align:center">Nog geen beloning ingesteld. Papa of mama zet hem klaar bij + Nieuw → Spaardoel.</p><span class="hud jst-big">${pts} punten</span>`}
      </section>
      <section class="jst-card cut s5"><h3 class="hud">Vandaag</h3>
        ${today ? today.list.map((e) => `<div class="jst-ev"><span class="hud">${e.allDay ? 'Dag' : esc(timeOf(e.start))}</span>${esc(e.title)}</div>`).join('') : '<p class="jst-mut">Niets in de agenda.</p>'}</section>
      <section class="jst-card cut s4"><div class="jst-ch"><h3 class="hud">Achievements</h3><span class="hud jst-mut">${G.fam.badges.filter((b) => b.got).length}/${G.fam.badges.length}</span></div>
        <div class="jst-badges">${G.fam.badges.map((b, i) => { const c = b.got ? ['#F97316', '#38BDF8', '#A3E635'][i % 3] : '#64748B'; return `<div class="jst-badge" style="opacity:${b.got ? 1 : 0.5}"><span style="color:${c}"><svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><polygon points="20,2 36,11 36,29 20,38 4,29 4,11" fill="#0B0F17" stroke="${c}" stroke-width="2"/></svg>${icon(b.icon, 18, 2.2)}</span><small>${esc(b.name)}</small></div>`; }).join('')}</div></section>
      <section class="jst-card cut s3"><h3 class="hud">Eten</h3><div class="jst-meal"><small class="hud">Vanavond</small><b>${meal.dish ? esc(meal.dish) : 'Nog niet gepland'}</b></div></section>
    </div></div>`;
  }

  // ---------- vensters (nieuw item, instellingen, pincode, menu) ----------
  function renderModal() {
    let host = $('#gz-modal');
    if (!host) { host = document.createElement('div'); host.id = 'gz-modal'; document.body.appendChild(host); }
    const html = G.modal ? `<div class="gz-overlay" data-gz="close-bg"><div class="gz-dialog ${G.modal === 'pin' ? 'small' : ''}" role="dialog" aria-modal="true">${modalBody()}</div></div>` : '';
    if (html !== G.lastModal) {
      const act = document.activeElement;
      const keep = act && act.id && host.contains(act) ? { id: act.id, s: act.selectionStart, e: act.selectionEnd } : null;
      host.innerHTML = html;
      G.lastModal = html;
      if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.s, keep.e); } catch (e) { /* */ } } }
    }
  }

  function modalBody() {
    if (G.modal === 'pin') return pinBody();
    if (G.modal === 'new') return newBody();
    if (G.modal === 'settings') return settingsBody();
    if (G.modal === 'menu') return menuBody();
    if (G.modal === 'post') return postBody();
    return '';
  }

  const head = (title, sub) => `<div class="gz-dh"><div><h2>${esc(title)}</h2>${sub ? `<span class="muted gz-small">${sub}</span>` : ''}</div><button type="button" class="btn icon-only" data-gz="close" aria-label="Sluiten"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;

  // Pincode
  let pinResolve = null;
  function askPin() {
    return new Promise((resolve, reject) => {
      const prev = G.modal;
      G.pinReturn = prev;
      G.form.pin = '';
      G.pinError = '';
      G.modal = 'pin';
      pinResolve = { resolve, reject };
      renderModal();
    });
  }
  function pinBody() {
    const dots = Array.from({ length: Math.max(4, G.form.pin.length) }, (_, i) => `<span class="gz-pindot ${i < G.form.pin.length ? 'on' : ''}"></span>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
    return `${head('Pincode', 'Voor instellingen, nieuwe items en goedkeuren')}
      <div class="gz-pindots">${dots}</div>${G.pinError ? `<p class="err">${esc(G.pinError)}</p>` : ''}
      <div class="gz-keypad">${keys.map((k) => `<button type="button" class="${k === 'OK' ? 'ok' : ''}" data-gz="pinkey" data-id="${k}" aria-label="${k === '⌫' ? 'Wissen' : k}">${k}</button>`).join('')}</div>`;
  }

  // Nieuw item
  const TYPES = [['afspraak', 'Afspraak'], ['taak', 'Taak'], ['routine', 'Routine'], ['spaardoel', 'Spaardoel'], ['lijst', 'Lijst']];
  const DAYS = [[1, 'ma'], [2, 'di'], [3, 'wo'], [4, 'do'], [5, 'vr'], [6, 'za'], [0, 'zo']];
  function newBody() {
    const f = G.form;
    const people = [...G.fam.profiles, ...(f.type === 'afspraak' ? [EXTRA.samen] : [])];
    const field = (id, label, val, attrs = '') => `<label class="gz-f"><span>${label}</span><input id="${id}" class="field" value="${esc(val ?? '')}" ${attrs}></label>`;
    let extra = '';
    if (f.type === 'afspraak') {
      extra = `<div class="gz-row3">${field('nf-date', 'Datum', f.date, 'type="date"')}${field('nf-from', 'Van (leeg = hele dag)', f.from, 'type="time"')}${field('nf-to', 'Tot', f.to, 'type="time"')}</div>
        ${field('nf-loc', 'Locatie (optioneel)', f.location)}
        <div class="gz-f"><span>Herhalen</span><div class="gz-chips">${[['nee', 'Niet'], ['day', 'Elke dag'], ['week', 'Elke week'], ['month', 'Elke maand']].map(([k, l]) => `<button type="button" class="gz-chip ${f.repeat === k ? 'on' : ''}" data-gz="nf" data-k="repeat" data-v="${k}">${l}</button>`).join('')}
        ${f.repeat !== 'nee' ? `<label class="gz-inline">aantal keer <input id="nf-count" class="field small" type="number" min="2" max="100" value="${esc(f.count || 10)}"></label>` : ''}</div></div>`;
    }
    if (f.type === 'taak' || f.type === 'routine') {
      extra += `<div class="gz-f"><span>Icoon</span><div class="gz-icons">${['star', 'bed', 'plate', 'dog', 'tooth', 'bag', 'trash', 'book', 'ball', 'cart', 'shirt', 'broom'].map((k) => `<button type="button" class="gz-ic ${f.icon === k ? 'on' : ''}" data-gz="nf" data-k="icon" data-v="${k}" aria-label="${k}">${icon(k, 20)}</button>`).join('')}</div></div>
        <div class="gz-f"><span>Welke dagen</span><div class="gz-chips">${DAYS.map(([n, l]) => `<button type="button" class="gz-chip ${f.days.includes(n) ? 'on' : ''}" data-gz="nf-day" data-v="${n}">${l}</button>`).join('')}</div></div>`;
    }
    if (f.type === 'routine') {
      extra += `<div class="gz-f"><span>Dagdeel</span><div class="seg">${['ochtend', 'avond'].map((p) => `<button type="button" class="${f.part === p ? 'on' : ''}" data-gz="nf" data-k="part" data-v="${p}">${p === 'ochtend' ? 'Ochtend' : 'Avond'}</button>`).join('')}</div></div>
        <label class="gz-f"><span>Stappen (één per regel)</span><textarea id="nf-steps" class="field" rows="4">${esc(f.steps || '')}</textarea></label>`;
    }
    const pointsLabel = { taak: 'Punten', routine: 'Bonuspunten als alles af is', spaardoel: 'Aantal punten nodig' }[f.type];
    if (pointsLabel) {
      extra += `<div class="gz-f"><span>${pointsLabel}</span><div class="gz-stepper"><button type="button" class="round" data-gz="nf-pts" data-v="-1" aria-label="Minder">−</button><b>${f.points}</b><button type="button" class="round" data-gz="nf-pts" data-v="1" aria-label="Meer">+</button></div></div>`;
    }
    const titlePh = { afspraak: 'Bijvoorbeeld: Tandarts', taak: 'Bijvoorbeeld: Hond uitlaten', routine: 'Bijvoorbeeld: Huiswerk', spaardoel: 'Bijvoorbeeld: Nieuwe voetbal', lijst: 'Bijvoorbeeld: Inpaklijst vakantie' }[f.type];
    const typeName = (TYPES.find((t) => t[0] === f.type) || [])[1] || '';
    return `${head(f.editId ? `${typeName} bewerken` : 'Nieuw toevoegen', G.fam.settings.pinSet ? 'Ontgrendeld met pincode' : '')}
      ${f.editId ? '' : `<div class="seg wide">${TYPES.map(([k, l]) => `<button type="button" class="${f.type === k ? 'on' : ''}" data-gz="nf-type" data-v="${k}">${l}</button>`).join('')}</div>`}
      ${f.type !== 'lijst' ? `<div class="gz-f"><span>Voor wie</span><div class="gz-chips">${people.map((p) => `<button type="button" class="gz-person ${f.who.includes(p.id) ? 'on' : ''}" style="--c:${esc(p.color)}" data-gz="nf-who" data-v="${esc(p.id)}" aria-pressed="${f.who.includes(p.id)}">${avatar(p, 30)}${esc(p.name)}</button>`).join('')}</div></div>` : ''}
      ${field('nf-title', 'Titel', f.title, `placeholder="${esc(titlePh)}"`)}
      ${extra}
      ${G.formError ? `<p class="err">${esc(G.formError)}</p>` : ''}
      <div class="gz-foot"><button type="button" class="btn" data-gz="${f.editId ? 'edit-back' : 'close'}">Annuleren</button><button type="button" class="btn primary" data-gz="nf-save">${G.busy ? 'Opslaan…' : 'Opslaan'}</button></div>`;
  }

  function newForm(type = 'taak') {
    return { type, who: ['joost'], title: '', icon: 'star', days: [0, 1, 2, 3, 4, 5, 6], part: 'ochtend', steps: '', points: type === 'spaardoel' ? 50 : type === 'routine' ? 5 : 2, date: todayStr(), from: '', to: '', location: '', repeat: 'nee', count: 10 };
  }

  function readForm() {
    const v = (id) => { const el = document.getElementById(id); return el ? el.value : undefined; };
    const f = G.form;
    for (const [id, k] of [['nf-title', 'title'], ['nf-date', 'date'], ['nf-from', 'from'], ['nf-to', 'to'], ['nf-loc', 'location'], ['nf-steps', 'steps'], ['nf-count', 'count']]) {
      const x = v(id);
      if (x !== undefined) f[k] = x;
    }
  }

  async function saveNew() {
    readForm();
    const f = G.form;
    G.formError = '';
    if (!f.title.trim()) { G.formError = 'Geef het een titel.'; renderModal(); return; }
    if (f.type !== 'lijst' && !f.who.length) { G.formError = 'Kies voor wie het is.'; renderModal(); return; }
    const body = { type: f.type, who: f.who, title: f.title, icon: f.icon, days: f.days, part: f.part, points: f.points };
    if (f.type === 'routine') body.steps = f.steps.split('\n').map((s) => s.trim()).filter(Boolean);
    if (f.type === 'afspraak') Object.assign(body, { date: f.date, from: f.from, to: f.to, location: f.location, repeat: f.repeat, count: f.count });
    G.busy = true; renderModal();
    try {
      if (f.editId) {
        await api('PUT', `/api/family/items/${f.type}/${encodeURIComponent(f.editId)}`, body);
        toast('Opgeslagen');
        G.busy = false;
        await load();
        G.form = { sec: f.returnSec || 'taken' }; G.modal = 'settings'; renderModal();
        return;
      }
      await api('POST', '/api/family/items', body);
      G.modal = null;
      toast(`${TYPES.find((t) => t[0] === f.type)[1]} toegevoegd`);
      load();
    } catch (e) {
      G.formError = e.message;
    }
    G.busy = false; renderModal();
  }

  // Weekmenu
  function menuBody() {
    const f = G.form;
    const d = new Date(`${f.date}T12:00:00Z`).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    return `${head('Wat eten we?', esc(d))}
      <label class="gz-f"><span>Gerecht</span><input id="mf-dish" class="field" value="${esc(f.dish || '')}" placeholder="Bijvoorbeeld: Pasta pesto"></label>
      <div class="gz-f"><span>Wie kookt</span><div class="gz-chips">${[...G.fam.profiles, EXTRA.samen].map((p) => `<button type="button" class="gz-person ${f.cook === p.id ? 'on' : ''}" style="--c:${esc(p.color)}" data-gz="mf-cook" data-v="${esc(p.id)}">${avatar(p, 30)}${esc(p.name)}</button>`).join('')}</div></div>
      <div class="gz-foot"><button type="button" class="btn" data-gz="mf-clear">Leegmaken</button><button type="button" class="btn primary" data-gz="mf-save">Opslaan</button></div>`;
  }

  // Instellingen
  const SECTIONS = [['agenda', "Agenda's"], ['punten', 'Punten en spaardoelen'], ['taken', 'Taken en routines'], ['profielen', 'Profielen'], ['pincode', 'Pincode']];
  function settingsBody() {
    const sec = G.form.sec || 'agenda';
    const s = G.fam.settings;
    let body = '';
    if (sec === 'agenda') {
      const names = { erik: 'Erik', pauline: 'Pauline', samen: 'Samen (Erik en Pauline)', joost: 'Joost' };
      const chk = G.check || {};
      body = `<div class="gz-step-box"><b>1. Sleutel van het serviceaccount</b>
          <span class="muted gz-small">${s.keyUploaded ? `Geüpload. Deel elke agenda met <code>${esc(G.fam.serviceEmail || '')}</code> en kies "Wijzigingen aanbrengen in afspraken".` : 'Kies het JSON-bestand dat je bij Google Cloud hebt gedownload. Het wordt alleen op de NAS bewaard.'}</span>
          <label class="btn gz-file">${s.keyUploaded ? 'Andere sleutel kiezen' : 'JSON-bestand kiezen'}<input type="file" accept=".json,application/json" id="st-key" hidden></label></div>
        <div class="gz-step-box"><b>2. Agenda-ID's</b><span class="muted gz-small">Voor een hoofdagenda is dat het Gmail-adres.</span>
          ${Object.keys(names).map((k) => `<label class="gz-f row"><span><i class="gz-dot" style="background:${esc(prof(k).color)}"></i>${names[k]}</span><input id="st-cal-${k}" class="field" value="${esc(G.form.cal ? G.form.cal[k] : s.calendars[k])}" placeholder="naam@gmail.com">${chk[k] ? `<em class="${chk[k].ok ? 'ok' : 'bad'}">${esc(chk[k].message)}</em>` : ''}</label>`).join('')}</div>
        <div class="gz-step-box"><b>3. Afvalkalender</b><span class="muted gz-small">Plak de link van jullie adres op mijnafvalwijzer.nl (bijv. https://mijnafvalwijzer.nl/nl/1234AB/1/) of een iCal-link (webcal:// of https://).</span>
          <label class="gz-f row"><span><i class="gz-dot" style="background:#6B7280"></i>Afval</span><input id="st-afval" class="field" value="${esc(G.form.afval !== undefined ? G.form.afval : s.afvalUrl)}" placeholder="https://…">${chk.afval ? `<em class="${chk.afval.ok ? 'ok' : 'bad'}">${esc(chk.afval.message)}</em>` : ''}</label></div>
        <div class="gz-step-box"><b>4. Extra agenda's</b><span class="muted gz-small">Bijvoorbeeld de AZ-wedstrijden. Plak de iCal-link (webcal:// of https://) en kies bij wie hij hoort; de afspraken krijgen dan diens kleur.</span>
          ${(s.extraCals || []).map((x) => `<div class="gz-set"><span><b><i class="gz-dot" style="background:${esc(prof(x.who).color)}"></i> ${esc(x.name)} · ${esc(prof(x.who).name)}</b><small class="muted">${esc(x.url.length > 60 ? `${x.url.slice(0, 60)}…` : x.url)}</small>${chk[`extra:${x.id}`] ? `<small class="${chk[`extra:${x.id}`].ok ? 'ok' : 'bad'}">${esc(chk[`extra:${x.id}`].message)}</small>` : ''}</span>
            <button type="button" class="btn" data-gz="st-x-del" data-id="${esc(x.id)}">Verwijderen</button></div>`).join('')}
          <div class="gz-xadd"><input id="st-x-name" class="field" placeholder="Naam, bijv. AZ" maxlength="40" value="${esc(G.form.xname || '')}"><input id="st-x-url" class="field" placeholder="webcal://… of https://…" value="${esc(G.form.xurl || '')}"></div>
          <div class="gz-chips">${[...G.fam.profiles, EXTRA.samen].map((p) => `<button type="button" class="gz-person ${(G.form.xwho || 'erik') === p.id ? 'on' : ''}" style="--c:${esc(p.color)}" data-gz="st-x-who" data-v="${esc(p.id)}">${avatar(p, 26)}${esc(p.name)}</button>`).join('')}
            <button type="button" class="btn primary" data-gz="st-x-add">Toevoegen</button></div></div>
        <div class="gz-foot"><button type="button" class="btn" data-gz="st-check">${G.busy ? 'Controleren…' : 'Controleren'}</button><button type="button" class="btn primary" data-gz="st-save-cal">Opslaan</button></div>`;
    } else if (sec === 'punten') {
      body = `<div class="gz-set"><span><b>Goedkeuren door ouder</b><small class="muted">Punten van Joost pas bijschrijven na goedkeuring</small></span>
          <button type="button" class="switch" role="switch" aria-checked="${s.approve}" data-gz="st-approve" aria-label="Goedkeuren door ouder"></button></div>
        <b>Spaardoelen</b>
        ${G.fam.goals.map((g) => `<div class="gz-set"><span><b>${esc(prof(g.who).name)} · ${esc(g.title)}</b><small class="muted">${G.fam.points[g.who] || 0} / ${g.target} punten</small></span>
          <span class="gz-btns"><button type="button" class="btn" data-gz="edit" data-kind="spaardoel" data-id="${esc(g.id)}">Bewerken</button><button type="button" class="btn" data-gz="st-redeem" data-id="${esc(g.id)}" ${(G.fam.points[g.who] || 0) < g.target ? 'disabled' : ''}>Inwisselen</button><button type="button" class="btn" data-gz="st-del" data-kind="goal" data-id="${esc(g.id)}">Verwijderen</button></span></div>`).join('') || '<p class="muted">Nog geen spaardoel. Maak er een met + Nieuw → Spaardoel.</p>'}
        <b>Punten nu</b><div class="gz-tags">${G.fam.profiles.map((p) => `<span class="gz-tag">${esc(p.name)}: ${G.fam.points[p.id] || 0} punten · level ${(G.fam.levels[p.id] || {}).level || 1}</span>`).join('')}</div>`;
    } else if (sec === 'taken') {
      const dayText = (d) => (d && d.length === 7 ? 'elke dag' : (d || []).map((n) => DAYS.find((x) => x[0] === n)[1]).join(', '));
      body = `${G.fam.allTasks.map((t) => `<div class="gz-set"><span><b>${esc(t.title)}</b><small class="muted">Taak · ${esc(prof(t.who).name)} · ${t.date ? esc(t.date) : dayText(t.days)} · ${t.points} punten</small></span><span class="gz-btns"><button type="button" class="btn" data-gz="edit" data-kind="taak" data-id="${esc(t.id)}">Bewerken</button><button type="button" class="btn" data-gz="st-del" data-kind="task" data-id="${esc(t.id)}">Verwijderen</button></span></div>`).join('')}
        ${G.fam.allRoutines.map((r) => `<div class="gz-set"><span><b>${esc(r.title)}</b><small class="muted">Routine · ${esc(prof(r.who).name)} · ${r.part} · ${dayText(r.days)} · ${r.steps.length} stappen · bonus ${r.bonus}</small></span><span class="gz-btns"><button type="button" class="btn" data-gz="edit" data-kind="routine" data-id="${esc(r.id)}">Bewerken</button><button type="button" class="btn" data-gz="st-del" data-kind="routine" data-id="${esc(r.id)}">Verwijderen</button></span></div>`).join('')}
        ${G.fam.lists.map((l) => `<div class="gz-set"><span><b>${esc(l.name)}</b><small class="muted">Lijst · ${l.items.length} items</small></span><button type="button" class="btn" data-gz="st-del" data-kind="list" data-id="${esc(l.id)}">Verwijderen</button></div>`).join('')}`;
    } else if (sec === 'profielen') {
      const pal = ['#EA580C', '#DB2777', '#2563EB', '#DC2626', '#15803D', '#7C3AED', '#0891B2', '#CA8A04'];
      body = G.fam.profiles.map((p) => `<div class="gz-set"><span class="gz-pl">${avatar(p, 48)}<span><b>${esc(p.name)}</b><small class="muted">${p.role === 'child' ? 'Kind · eigen game-pagina' : 'Ouder'}</small></span></span>
        <span class="gz-pal">${pal.map((c) => `<button type="button" class="gz-sw ${p.color === c ? 'on' : ''}" style="background:${c}" data-gz="st-color" data-id="${esc(p.id)}" data-v="${c}" aria-label="Kleur ${c}"></button>`).join('')}</span></div>`).join('');
    } else if (sec === 'pincode') {
      body = `<p class="muted">De pincode beschermt de instellingen, nieuwe items en het goedkeuren van punten. Na invoeren blijft hij 10 minuten geldig.</p>
        <label class="gz-f"><span>${s.pinSet ? 'Nieuwe pincode' : 'Pincode instellen'} (4 tot 8 cijfers)</span><input id="st-pin" class="field" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></label>
        <div class="gz-foot">${s.pinSet ? '<button type="button" class="btn" data-gz="st-pin-off">Pincode uitzetten</button>' : '<span></span>'}<button type="button" class="btn primary" data-gz="st-pin">Opslaan</button></div>`;
    }
    return `${head('Instellingen', s.pinSet ? 'Ontgrendeld met pincode' : 'Tip: stel een pincode in, zodat Joost hier niet bij kan')}
      <div class="gz-set-wrap"><nav class="gz-set-nav">${SECTIONS.map(([k, l]) => `<button type="button" class="${sec === k ? 'on' : ''}" data-gz="st-sec" data-v="${k}">${l}</button>`).join('')}</nav>
      <div class="gz-set-body">${G.formError ? `<p class="err">${esc(G.formError)}</p>` : ''}${body}</div></div>`;
  }

  // ---------- acties ----------
  async function act(el) {
    const a = el.dataset.gz;
    const id = el.dataset.id;
    const t = todayStr();
    try {
      if (a === 'home') { G.view = 'home'; G.win = ''; render(); window.scrollTo(0, 0); }
      else if (a === 'open-person') {
        G.person = id; G.view = prof(id).role === 'child' ? 'joost' : 'profile'; G.win = ''; render(); window.scrollTo(0, 0);
      } else if (a === 'who') { G.who = id; render(); }
      else if (a === 'part') { G.part = id; render(); }
      else if (a === 'pview') { G.profileView = id; render(); }
      else if (a === 'list') { G.listId = id; render(); }
      else if (a === 'task') {
        const task = G.fam.tasks.find((x) => x.id === id);
        const was = task && task.status;
        if (task) task.status = was ? null : 'pending';
        if (!was && task) G.win = `+${task.points} XP · ${task.title}`; else G.win = '';
        render();
        await api('POST', `/api/family/tasks/${encodeURIComponent(id)}/toggle`, { date: t });
      } else if (a === 'step') {
        const r = G.fam.routines.find((x) => x.id === id);
        const s = el.dataset.step;
        if (r) r.doneSteps = r.doneSteps.includes(s) ? r.doneSteps.filter((x) => x !== s) : [...r.doneSteps, s];
        render();
        const res = await api('POST', `/api/family/routines/${encodeURIComponent(id)}/step`, { stepId: s, date: t });
        if (res.complete && r && r.bonus) toast(`${r.title} voltooid! +${r.bonus} bonus`);
      } else if (a === 'approve' || a === 'reject') {
        await api('POST', `/api/family/tasks/${encodeURIComponent(id)}/approve`, { date: el.dataset.date, ok: a === 'approve' });
        toast(a === 'approve' ? 'Goedgekeurd, punten bijgeschreven' : 'Teruggezet');
      } else if (a === 'item') {
        await api('POST', `/api/family/lists/${encodeURIComponent(G.listId)}/items/${encodeURIComponent(id)}/toggle`);
      } else if (a === 'clear') {
        await api('POST', `/api/family/lists/${encodeURIComponent(G.listId)}/clear`);
      } else if (a === 'note-del') {
        await api('DELETE', `/api/family/notes/${encodeURIComponent(id)}`);
      } else if (a === 'menu') {
        const m = G.fam.menu.find((x) => x.date === id) || {};
        G.form = { date: id, dish: m.dish || '', cook: m.cook || '' }; G.modal = 'menu'; renderModal();
        setTimeout(() => { const i = document.getElementById('mf-dish'); if (i) i.focus(); }, 50);
      } else if (a === 'mf-cook') { G.form.dish = document.getElementById('mf-dish').value; G.form.cook = G.form.cook === el.dataset.v ? '' : el.dataset.v; renderModal(); }
      else if (a === 'mf-save' || a === 'mf-clear') {
        const dish = a === 'mf-clear' ? '' : document.getElementById('mf-dish').value;
        await api('PUT', '/api/family/menu', { date: G.form.date, dish, cook: a === 'mf-clear' ? '' : G.form.cook });
        G.modal = null; renderModal();
      } else if (a === 'new') {
        if (G.fam.settings.pinSet && !pinValid()) await askPin();
        G.form = newForm('taak'); G.formError = ''; G.modal = 'new'; renderModal();
      } else if (a === 'nf-type') { readForm(); const keep = { who: G.form.who, title: G.form.title }; G.form = { ...newForm(el.dataset.v), ...keep }; if (el.dataset.v !== 'afspraak') G.form.who = G.form.who.filter((w) => w !== 'samen'); renderModal(); }
      else if (a === 'nf') { readForm(); G.form[el.dataset.k] = el.dataset.v; renderModal(); }
      else if (a === 'nf-who') { readForm(); const v = el.dataset.v; if (G.form.editId) G.form.who = [v]; else G.form.who = G.form.who.includes(v) ? G.form.who.filter((x) => x !== v) : [...G.form.who, v]; renderModal(); }
      else if (a === 'edit') {
        const kind = el.dataset.kind;
        const src = kind === 'taak' ? G.fam.allTasks : kind === 'routine' ? G.fam.allRoutines : G.fam.goals;
        const it = src.find((x) => x.id === id);
        if (!it) return;
        G.form = { ...newForm(kind), editId: id, who: [it.who], title: it.title, returnSec: G.form.sec };
        if (kind === 'taak') Object.assign(G.form, { icon: it.icon || 'star', points: it.points, days: it.days || [0, 1, 2, 3, 4, 5, 6] });
        if (kind === 'routine') Object.assign(G.form, { icon: it.icon || 'star', points: it.bonus, days: it.days, part: it.part, steps: it.steps.map((s) => s.title).join('\n') });
        if (kind === 'spaardoel') G.form.points = it.target;
        G.formError = ''; G.modal = 'new'; renderModal();
      } else if (a === 'edit-back') { G.form = { sec: G.form.returnSec || 'taken' }; G.formError = ''; G.modal = 'settings'; renderModal(); }
      else if (a === 'nf-day') { readForm(); const v = Number(el.dataset.v); G.form.days = G.form.days.includes(v) ? G.form.days.filter((x) => x !== v) : [...G.form.days, v]; renderModal(); }
      else if (a === 'nf-pts') { readForm(); G.form.points = Math.max(0, Math.min(1000, (Number(G.form.points) || 0) + Number(el.dataset.v) * (G.form.type === 'spaardoel' ? 5 : 1))); renderModal(); }
      else if (a === 'nf-save') { await saveNew(); }
      else if (a === 'settings') {
        if (G.fam.settings.pinSet && !pinValid()) await askPin();
        G.form = { sec: 'agenda' }; G.formError = ''; G.check = null; G.modal = 'settings'; renderModal();
      } else if (a === 'st-sec') { G.form = { sec: el.dataset.v }; G.formError = ''; renderModal(); }
      else if (a === 'st-check') {
        await saveCalendars(false);
        G.busy = true; renderModal();
        try { G.check = await api('GET', '/api/family/calendars/check'); } finally { G.busy = false; }
        renderModal();
        load();
      } else if (a === 'st-save-cal') { await saveCalendars(true); }
      else if (a === 'st-x-who') { keepCalInputs(); G.form.xwho = el.dataset.v; renderModal(); }
      else if (a === 'st-x-add') {
        keepCalInputs();
        const name = G.form.xname || '';
        const url = G.form.xurl || '';
        if (!url) { G.formError = 'Plak eerst de iCal-link.'; renderModal(); return; }
        const list = [...(G.fam.settings.extraCals || []), { name: name || 'Agenda', url, who: G.form.xwho || 'erik' }];
        await api('PUT', '/api/family/settings', { extraCals: list });
        G.formError = ''; G.form.xname = ''; G.form.xurl = '';
        toast(`${name || 'Agenda'} toegevoegd`);
        await load();
        G.check = await api('GET', '/api/family/calendars/check').catch(() => G.check);
        renderModal();
      } else if (a === 'st-x-del') {
        keepCalInputs();
        const list = (G.fam.settings.extraCals || []).filter((x) => x.id !== id);
        await api('PUT', '/api/family/settings', { extraCals: list });
        await load();
        renderModal();
      }
      else if (a === 'st-approve') { await api('PUT', '/api/family/settings', { approve: !G.fam.settings.approve }); }
      else if (a === 'st-redeem') { await api('POST', `/api/family/goals/${encodeURIComponent(id)}/redeem`); toast('Ingewisseld!'); }
      else if (a === 'st-del') {
        await api('DELETE', `/api/family/${el.dataset.kind}/${encodeURIComponent(id)}`);
        toast('Verwijderd');
      } else if (a === 'st-color') { await api('PUT', '/api/family/settings', { profiles: [{ id, color: el.dataset.v }] }); }
      else if (a === 'st-pin') {
        const v = document.getElementById('st-pin').value;
        await api('PUT', '/api/family/settings', { newPin: v });
        const r = await api('POST', '/api/pin/verify', { pin: v });
        setPin(r.token); toast('Pincode opgeslagen');
        G.formError = ''; await load();
      } else if (a === 'st-pin-off') { await api('PUT', '/api/family/settings', { newPin: '' }); toast('Pincode uitgezet'); await load(); }
      else if (a === 'pinkey') {
        const k = el.dataset.id;
        if (k === '⌫') G.form.pin = G.form.pin.slice(0, -1);
        else if (k === 'OK') { await submitPin(); return; }
        else if (G.form.pin.length < 8) G.form.pin += k;
        renderModal();
      } else if (a === 'ss-open') {
        G.post = Number(id); G.modal = 'post'; renderModal();
        const sc = G.school;
        if (sc && ssIsNew(sc, G.post)) { sc.read = [...(sc.read || []), G.post]; render(); api('POST', '/api/school/seen', { id: G.post }).catch(() => {}); }
      } else if (a === 'ss-seen-all') {
        const top = Math.max(0, ...((G.school && G.school.posts) || []).slice(0, 2).map((x) => x.id));
        if (G.school) { G.school.lastSeen = top; G.school.read = []; } render();
        await api('POST', '/api/school/seen', { all: true });
      } else if (a === 'ss-refresh') {
        G.school = await api('POST', '/api/school/refresh'); render();
      } else if (a === 'ss-logout') {
        if (!G.ssConfirm) { G.ssConfirm = true; toast('Klik nog een keer op Ontkoppelen om Social Schools los te koppelen'); setTimeout(() => { G.ssConfirm = false; }, 5000); return; }
        G.ssConfirm = false;
        await api('POST', '/api/school/logout', null, { pin: true });
        G.school = await api('GET', '/api/school'); render();
      } else if (a === 'close' || a === 'close-bg') {
        if (a === 'close-bg' && el !== G.lastTarget) return;
        if (G.modal === 'pin' && pinResolve) { pinResolve.reject(new Error('Geannuleerd')); pinResolve = null; }
        G.modal = null; G.formError = ''; renderModal();
      }
    } catch (e) {
      if (e.message === 'Geannuleerd') return;
      if (G.modal && G.modal !== 'pin') { G.formError = e.message; renderModal(); } else toast(e.message);
      load();
    }
  }

  function pinValid() { return !!pinToken && G.pinAt && Date.now() - G.pinAt < 9 * 60000; }
  function setPin(tok) { pinToken = tok; G.pinAt = Date.now(); try { sessionStorage.setItem('td-pin', tok); } catch (e) { /* */ } }

  async function submitPin() {
    try {
      const r = await fetch('/api/pin/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: G.form.pin }) }).then(async (x) => ({ ok: x.ok, d: await x.json() }));
      if (!r.ok) throw new Error(r.d.error || 'Verkeerde pincode');
      setPin(r.d.token);
      G.modal = G.pinReturn && G.pinReturn !== 'pin' ? G.pinReturn : null;
      renderModal();
      if (pinResolve) { pinResolve.resolve(); pinResolve = null; }
    } catch (e) {
      G.pinError = e.message; G.form.pin = ''; renderModal();
    }
  }

  // Ingetypte waarden bewaren als het venster opnieuw getekend wordt
  function keepCalInputs() {
    const cal = {};
    for (const k of ['erik', 'pauline', 'samen', 'joost']) { const el = document.getElementById(`st-cal-${k}`); if (el) cal[k] = el.value.trim(); }
    if (Object.keys(cal).length) G.form.cal = cal;
    const val = (i) => { const el = document.getElementById(i); return el ? el.value.trim() : undefined; };
    if (val('st-afval') !== undefined) G.form.afval = val('st-afval');
    if (val('st-x-name') !== undefined) G.form.xname = val('st-x-name');
    if (val('st-x-url') !== undefined) G.form.xurl = val('st-x-url');
  }

  async function saveCalendars(close) {
    const cal = {};
    for (const k of ['erik', 'pauline', 'samen', 'joost']) { const el = document.getElementById(`st-cal-${k}`); if (el) cal[k] = el.value.trim(); }
    const afvalEl = document.getElementById('st-afval');
    G.form.cal = cal; G.form.afval = afvalEl ? afvalEl.value.trim() : '';
    await api('PUT', '/api/family/settings', { calendars: cal, afvalUrl: G.form.afval });
    if (close) { toast("Agenda's opgeslagen"); G.modal = null; renderModal(); }
    load();
  }

  // ---------- gebeurtenissen ----------
  document.addEventListener('pointerdown', (ev) => { G.lastTarget = ev.target; }, true);
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-gz]');
    if (!el) return;
    if (el.dataset.gz === 'close-bg' && ev.target !== el) return; // klik binnen het venster
    ev.preventDefault();
    act(el);
  });
  document.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('[data-gzform]');
    if (!form) return;
    ev.preventDefault();
    const kind = form.dataset.gzform;
    if (kind === 'ss-login') {
      const user = document.getElementById('ss-user').value.trim();
      const pass = document.getElementById('ss-pass').value;
      G.form.ssUser = user; G.ssError = '';
      if (!user || !pass) { G.ssError = 'Vul je e-mailadres en wachtwoord in'; render(); return; }
      G.busy = true; render();
      try { G.school = await api('POST', '/api/school/login', { username: user, password: pass }, { pin: true }); G.form.ssUser = ''; }
      catch (e) { if (e.message !== 'Geannuleerd') G.ssError = e.message; }
      G.busy = false; render();
      return;
    }
    const input = form.querySelector('input');
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    try {
      if (kind === 'item') await api('POST', `/api/family/lists/${encodeURIComponent(G.listId)}/items`, { text: v.split(/,\s*/) });
      if (kind === 'note') await api('POST', '/api/family/notes', { who: G.view === 'profile' ? G.person : 'erik', text: v });
    } catch (e) { toast(e.message); }
  });
  document.addEventListener('change', async (ev) => {
    if (ev.target.id !== 'st-key') return;
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      const json = await file.text();
      const r = await api('POST', '/api/family/google-key', { json });
      toast(`Sleutel opgeslagen (${r.email})`);
      await load();
    } catch (e) { G.formError = e.message; renderModal(); }
  });
  document.addEventListener('keydown', (ev) => {
    if (G.modal === 'pin' && /^[0-9]$/.test(ev.key)) { if (G.form.pin.length < 8) { G.form.pin += ev.key; renderModal(); } }
    else if (G.modal === 'pin' && ev.key === 'Backspace') { G.form.pin = G.form.pin.slice(0, -1); renderModal(); }
    else if (G.modal === 'pin' && ev.key === 'Enter') submitPin();
    else if (G.modal && ev.key === 'Escape') { if (pinResolve) { pinResolve.reject(new Error('Geannuleerd')); pinResolve = null; } G.modal = null; renderModal(); }
  });

  // Elke minuut de agenda verversen en om middernacht een nieuwe dag
  let lastDay = todayStr();
  setInterval(() => {
    if (todayStr() !== lastDay) { lastDay = todayStr(); load(); }
  }, 60000);
  setInterval(() => { if (!$('#tab-gezin').hidden) load(); }, 5 * 60000);

  window.Gezin = {
    show() { if (!G.fam) load(); else render(); },
    onMessage(msg) { if (msg.type === 'family' || msg.type === 'agenda' || msg.type === 'school') refreshSoon(); },
  };
  // Het tabblad kan al open staan voordat dit script geladen is (bijvoorbeeld via #gezin)
  if ($('#tab-gezin') && !$('#tab-gezin').hidden) load();
})();
