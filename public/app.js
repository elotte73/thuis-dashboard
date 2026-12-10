/* Thuis Dashboard – webapp (versie 1)
 * Haalt de toestand op van de server, luistert live mee via WebSocket en tekent de tabbladen.
 */
(function () {
  'use strict';

  const S = { status: 'connecting', error: null, zones: {}, devices: {}, roles: {}, settings: { theme: 'light' }, history: null };
  const ui = { tab: 'overzicht', expanded: {} };

  // ---------- hulpjes ----------
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl = (n, d = 0) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const fmtW = (w) => {
    if (w == null) return '–';
    return Math.abs(w) >= 1000 ? `${nl(w / 1000, 2)} kW` : `${nl(w)} W`;
  };
  const fmtKwh = (v, d = 1) => (v == null ? '–' : `${nl(v, d)} kWh`);
  const dev = (id) => (id ? S.devices[id] : null);
  const cap = (id, c) => { const d = dev(id); return d ? d.caps[c] : null; };
  const capTitle = (id, c, value) => {
    const d = dev(id);
    const m = d && d.meta[c];
    const v = m && m.values && m.values.find((x) => x.id === value);
    return v ? v.title : value;
  };
  const zoneName = (zid) => (S.zones[zid] ? S.zones[zid].name : 'Overig');
  const isLight = (d) => d.class === 'light' || d.virtualClass === 'light';
  const isCover = (d) => 'windowcoverings_state' in d.caps || 'windowcoverings_set' in d.caps;

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  async function api(method, url, body) {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Fout ${res.status}`);
    return data;
  }

  // ---------- live verbinding ----------
  let ws;
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'state') Object.assign(S, msg.state);
      else if (msg.type === 'cap') { const d = S.devices[msg.id]; if (d) d.caps[msg.cap] = msg.value; }
      else if (msg.type === 'device') { if (S.devices[msg.device.id]) Object.assign(S.devices[msg.device.id], msg.device); }
      else if (msg.type === 'status') { S.status = msg.status; S.error = msg.error; }
      else if (msg.type === 'settings') S.settings = msg.settings;
      schedule();
    };
    ws.onclose = () => {
      S.status = 'offline';
      S.error = 'Geen verbinding met het dashboard op de NAS';
      schedule();
      setTimeout(connect, 3000);
    };
  }

  // ---------- tekenen ----------
  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; render(); });
  }

  function render() {
    applyTheme();
    renderStatus();
    if (ui.tab === 'overzicht') $('#tab-overzicht').innerHTML = overzicht();
    if (ui.tab === 'energie') $('#tab-energie').innerHTML = energie();
  }

  function applyTheme() {
    let theme = S.settings.theme || 'light';
    if (theme === 'auto') {
      const h = new Date().getHours();
      theme = h >= 7 && h < 19 ? 'light' : 'dark';
    }
    document.body.className = theme === 'dark' ? 'th-dark' : 'th-light';
    $('#themeBtn').textContent = theme === 'dark' ? 'Licht' : 'Donker';
    document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#0F1115' : '#F4F6F8');
  }

  function renderStatus() {
    const el = $('#status');
    el.className = `status ${S.status}`;
    el.querySelector('.status-text').textContent = S.status === 'online' ? 'Homey online' : S.status === 'connecting' ? 'Verbinden…' : 'Homey offline';
  }

  function offlineBanner() {
    if (S.status === 'online') return '';
    return `<div class="offline-banner">Geen verbinding met Homey${S.error ? `: ${esc(S.error)}` : ''}. De waarden hieronder kunnen verouderd zijn.</div>`;
  }

  // ----- Energie-gegevens samenvatten -----
  function energy() {
    const r = S.roles || {};
    const grid = cap(r.p1, 'measure_power');
    const solar = cap(r.solar, 'measure_power');
    const batt = r.battery;
    let house = cap(batt, 'measure_power.load');
    if (house == null && grid != null) house = grid + (solar || 0);
    return {
      grid, solar, house,
      soc: cap(batt, 'measure_battery'),
      battPower: cap(batt, 'measure_power'),
      battStatus: batt ? capTitle(batt, 'anker_battery_status', cap(batt, 'anker_battery_status')) : null,
      today: cap(r.p1, 'meter_power.daily'),
      gasToday: cap(r.p1, 'meter_gas.daily'),
      phasePct: cap(r.p1, 'net_load_phase1_pct'),
      tariff: cap(r.p1, 'tariff'),
    };
  }

  function gridLabel(w) {
    if (w == null) return 'Net';
    return w < 0 ? 'Teruglevering' : 'Van het net';
  }

  // ----- Tabblad Overzicht -----
  function overzicht() {
    const e = energy();
    return `${offlineBanner()}
    <div class="grid">
      <section class="card s6">
        <div class="card-head"><h2>Energie nu</h2><span>P1-meter</span></div>
        <div><div class="big">${fmtW(e.grid == null ? null : Math.abs(e.grid))}</div><div class="muted" style="font-size:13px">${gridLabel(e.grid)}${e.phasePct != null ? ` · ${nl(e.phasePct)}% van je aansluiting` : ''}</div></div>
        <div class="flow">
          <div class="chipbox c-sun"><span class="label">Zon</span><span class="val">${fmtW(e.solar)}</span></div>
          <div class="chipbox c-plain"><span class="label">Batterij</span><span class="val">${e.soc == null ? '–' : `${nl(e.soc)}%`}</span><span class="sub">${esc(e.battStatus || '')}</span></div>
          <div class="chipbox c-ok"><span class="label">Huis</span><span class="val">${fmtW(e.house)}</span></div>
          <div class="chipbox c-net"><span class="label">Vandaag</span><span class="val">${fmtKwh(e.today)}</span></div>
        </div>
      </section>
      ${klimaatCard('s3')}
      <section class="card s3">
        <div class="card-head"><h2>Snel</h2></div>
        <div class="rows">
          <button type="button" class="btn primary" data-act="lights-all" data-on="false">Alle lampen uit</button>
          <button type="button" class="btn" data-act="lights-all" data-on="true">Alle lampen aan</button>
          <div class="actions2">
            <button type="button" class="btn" data-act="covers-all" data-state="down">Screens dicht</button>
            <button type="button" class="btn" data-act="covers-all" data-state="up">Screens open</button>
          </div>
        </div>
      </section>
      ${lampenCard('s7')}
      ${screensCard('s5')}
    </div>`;
  }

  function klimaatCard(span) {
    const id = S.roles.thermostat;
    const d = dev(id);
    if (!d) return `<section class="card ${span}"><div class="card-head"><h2>Klimaat</h2></div><p class="muted">Geen thermostaat gevonden.</p></section>`;
    const target = d.caps.target_temperature;
    const now = d.caps.measure_temperature;
    const mode = d.caps.thermostat_mode;
    return `<section class="card ${span}">
      <div class="card-head"><h2>Klimaat</h2><span>${esc(d.name)}</span></div>
      <div class="thermo">
        <div class="thermo-dial"><strong>${target == null ? '–' : `${nl(target, target % 1 ? 1 : 0)}°`}</strong><span>${now == null ? '' : `nu ${nl(now, 1)}°`}</span></div>
        <div class="rows" style="gap:10px">
          <button type="button" class="round" data-act="temp" data-delta="0.5" aria-label="Temperatuur omhoog" ${d.available ? '' : 'disabled'}>+</button>
          <button type="button" class="round" data-act="temp" data-delta="-0.5" aria-label="Temperatuur omlaag" ${d.available ? '' : 'disabled'}>−</button>
        </div>
      </div>
      ${mode ? `<span class="muted" style="font-size:13px">Modus: ${esc(capTitle(id, 'thermostat_mode', mode))}</span>` : ''}
      ${d.available ? '' : '<span class="muted" style="font-size:13px">Thermostaat is onbeschikbaar</span>'}
    </section>`;
  }

  function groupByZone(filter) {
    const groups = {};
    for (const d of Object.values(S.devices)) {
      if (!filter(d)) continue;
      (groups[d.zone] = groups[d.zone] || []).push(d);
    }
    return Object.entries(groups)
      .map(([zid, list]) => ({ zid, name: zoneName(zid), list: list.sort((a, b) => a.name.localeCompare(b.name, 'nl')) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  }

  function lampenCard(span) {
    const groups = groupByZone((d) => isLight(d) && 'onoff' in d.caps);
    const total = Object.values(S.devices).filter((d) => isLight(d) && d.caps.onoff === true).length;
    const rows = groups.map((g) => {
      const on = g.list.filter((d) => d.caps.onoff === true).length;
      const open = !!ui.expanded[g.zid];
      return `<div>
        <div class="row">
          <button type="button" class="name" data-act="expand" data-zone="${esc(g.zid)}" aria-expanded="${open}">
            <strong>${esc(g.name)}</strong><span>${on} van ${g.list.length} aan</span>
          </button>
          <button type="button" class="switch" role="switch" aria-checked="${on > 0}" aria-label="Lampen ${esc(g.name)}" data-act="lights-zone" data-zone="${esc(g.zid)}" data-on="${on === 0}"></button>
        </div>
        ${open ? `<div class="sub-rows">${g.list.map((d) => `
          <div class="sub-row"><span>${esc(d.name)}${d.caps.dim != null && d.caps.onoff ? ` <span class="muted">· ${nl(d.caps.dim * 100)}%</span>` : ''}</span>
          <button type="button" class="switch" role="switch" aria-checked="${d.caps.onoff === true}" aria-label="${esc(d.name)}" data-act="toggle" data-id="${esc(d.id)}" ${d.available ? '' : 'disabled'}></button></div>`).join('')}</div>` : ''}
      </div>`;
    }).join('');
    return `<section class="card ${span}">
      <div class="card-head"><h2>Lampen</h2><span>${total} aan</span></div>
      <div class="rows">${rows || '<p class="muted">Geen lampen gevonden.</p>'}</div>
    </section>`;
  }

  const ICON_UP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
  const ICON_DOWN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const ICON_STOP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';

  function screensCard(span) {
    const groups = groupByZone(isCover);
    const rows = groups.map((g) => `
      <div class="row">
        <div class="name"><strong>${esc(g.name)}</strong><span>${g.list.length === 1 ? esc(g.list[0].name) : `${g.list.length} screens`}</span></div>
        <div class="cover-btns">
          <button type="button" class="tile-btn" data-act="covers-zone" data-zone="${esc(g.zid)}" data-state="up" aria-label="${esc(g.name)} open">${ICON_UP}</button>
          <button type="button" class="tile-btn" data-act="covers-zone" data-zone="${esc(g.zid)}" data-state="idle" aria-label="${esc(g.name)} stop">${ICON_STOP}</button>
          <button type="button" class="tile-btn" data-act="covers-zone" data-zone="${esc(g.zid)}" data-state="down" aria-label="${esc(g.name)} dicht">${ICON_DOWN}</button>
        </div>
      </div>`).join('');
    return `<section class="card ${span}">
      <div class="card-head"><h2>Screens</h2><span>per ruimte</span></div>
      <div class="rows">${rows || '<p class="muted">Geen screens gevonden.</p>'}</div>
    </section>`;
  }

  // ----- Tabblad Energie -----
  function energie() {
    const e = energy();
    const r = S.roles || {};
    const b = r.battery;
    const rated = cap(b, 'anker_rated_energy');
    const soc = e.soc;
    const stored = rated != null && soc != null ? (rated * soc) / 100 : null;
    const kpi = (cls, label, val, sub) => `<div class="chipbox ${cls} s2"><span class="label">${label}</span><span class="val">${val}</span><span class="sub">${sub}</span></div>`;
    const tariff = e.tariff == null ? '' : String(e.tariff).includes('1') ? 'Tarief laag' : 'Tarief normaal';
    return `${offlineBanner()}
    <div class="grid">
      ${kpi('c-net', gridLabel(e.grid), fmtW(e.grid == null ? null : Math.abs(e.grid)), e.phasePct != null ? `${nl(e.phasePct)}% van je fase` : '')}
      ${kpi('c-sun', 'Zon', fmtW(e.solar), esc(capTitle(r.solar, 'inverter_status', cap(r.solar, 'inverter_status')) || ''))}
      ${kpi('c-ok', 'Huis', fmtW(e.house), 'Totaal verbruik nu')}
      ${kpi('c-plain', 'Batterij', soc == null ? '–' : `${nl(soc)}%`, esc(e.battStatus || ''))}
      ${kpi('c-plain', 'Vandaag verbruikt', fmtKwh(e.today), tariff)}
      ${kpi('c-plain', 'Gas vandaag', e.gasToday == null ? '–' : `${nl(e.gasToday, 1)} m³`, '')}

      <section class="card s8">
        <div class="card-head"><h2>Verbruik en zon per uur</h2>
          <div class="legend"><span><i style="background:var(--accent)"></i>Verbruik</span><span><i style="background:var(--ring)"></i>Zon</span></div></div>
        ${chart()}
        <div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      </section>

      <section class="card s4" style="grid-row: span 2">
        <div class="card-head"><h2>Thuisbatterij</h2><span>${b ? esc(dev(b).name) : ''}${rated ? ` · ${nl(rated)} kWh` : ''}</span></div>
        ${b ? `
        <div class="thermo">
          <div class="ring" style="background: conic-gradient(var(--ok-t) 0 ${soc || 0}%, var(--chip) ${soc || 0}% 100%)">
            <div class="ring-inner"><strong>${soc == null ? '–' : `${nl(soc)}%`}</strong><span>${stored == null ? '' : `${nl(stored, 1)} kWh`}</span></div>
          </div>
          <div class="rows" style="gap:6px;font-size:13px">
            <strong>${esc(e.battStatus || '–')}</strong>
            <span class="muted">${e.battPower ? `${fmtW(Math.abs(e.battPower))}` : 'Geen vermogen'}</span>
            <span class="pill">Modus: ${esc(capTitle(b, 'target_power_mode', cap(b, 'target_power_mode')) || '–')}</span>
          </div>
        </div>
        <div class="kvlist sep">
          <div class="kv"><span>Noodstroomreserve</span><strong>${nl(cap(b, 'anker_backup_reserve_soc'))}%</strong></div>
          <div class="kv"><span>Ontladen tot</span><strong>${nl(cap(b, 'anker_discharge_limit_soc'))}%</strong></div>
          <div class="kv"><span>Laden tot</span><strong>${nl(cap(b, 'anker_charging_limit_soc'))}%</strong></div>
          <div class="kv"><span>Totaal geladen</span><strong>${fmtKwh(cap(b, 'meter_power.charged'))}</strong></div>
          <div class="kv"><span>Totaal ontladen</span><strong>${fmtKwh(cap(b, 'meter_power.discharged'))}</strong></div>
        </div>` : '<p class="muted">Geen thuisbatterij gevonden.</p>'}
        ${b && !dev(b).available ? '<p class="muted">Batterij is onbeschikbaar in Homey.</p>' : ''}
      </section>

      <section class="card s4">
        <div class="card-head"><h2>Zonnepanelen</h2><span>${r.solar ? esc(dev(r.solar).name) : ''}</span></div>
        <div class="kvlist">
          <div class="kv"><span>Nu</span><strong>${fmtW(e.solar)}</strong></div>
          <div class="kv"><span>Vandaag</span><strong>${fmtKwh(cap(r.solar, 'meter_power.day'), 2)}</strong></div>
          <div class="kv"><span>Deze maand</span><strong>${fmtKwh(cap(r.solar, 'meter_power.month'))}</strong></div>
          <div class="kv"><span>Dit jaar</span><strong>${fmtKwh(cap(r.solar, 'meter_power.year'), 0)}</strong></div>
        </div>
      </section>

      <section class="card s4">
        <div class="card-head"><h2>Meterstanden</h2><span>P1</span></div>
        <div class="kvlist">
          <div class="kv"><span>Stroom verbruikt</span><strong>${fmtKwh(cap(r.p1, 'meter_power.consumed'), 0)}</strong></div>
          <div class="kv"><span>Stroom teruggeleverd</span><strong>${fmtKwh(cap(r.p1, 'meter_power.returned'), 0)}</strong></div>
          <div class="kv"><span>Gas</span><strong>${cap(r.p1, 'meter_gas') == null ? '–' : `${nl(cap(r.p1, 'meter_gas'), 0)} m³`}</strong></div>
        </div>
      </section>
    </div>`;
  }

  function chart() {
    const h = S.history;
    if (!h || (!h.consumption && !h.solar)) return '<div class="chart" style="align-items:center;justify-content:center"><span class="muted">Nog geen gegevens voor vandaag</span></div>';
    const use = h.consumption || [];
    const sun = h.solar || [];
    const max = Math.max(1, ...use.filter((v) => v != null).map(Math.abs), ...sun.filter((v) => v != null));
    let cols = '';
    for (let i = 0; i < 24; i++) {
      const u = use[i] == null ? 0 : Math.max(0, use[i]);
      const s = sun[i] == null ? 0 : Math.max(0, sun[i]);
      cols += `<div class="col" title="${String(i).padStart(2, '0')}:00 – verbruik ${fmtW(use[i])}, zon ${fmtW(sun[i])}">
        ${s ? `<div class="b-sun" style="height:${(s / max) * 100}%"></div>` : ''}
        ${u ? `<div class="b-use" style="height:${(u / max) * 100}%"></div>` : ''}</div>`;
    }
    return `<div class="chart">${cols}</div>`;
  }

  async function loadHistory() {
    try { S.history = await api('GET', '/api/history/today'); schedule(); } catch (e) { /* stil */ }
  }

  // ---------- klikken ----------
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act], [data-tab], #themeBtn');
    if (!el) return;

    if (el.dataset.tab) {
      ui.tab = el.dataset.tab;
      document.querySelectorAll('.tab').forEach((t) => {
        const on = t.dataset.tab === ui.tab;
        t.classList.toggle('active', on);
        if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
      });
      document.querySelectorAll('.tabpanel').forEach((p) => { p.hidden = p.id !== `tab-${ui.tab}`; });
      if (ui.tab === 'energie') loadHistory();
      render();
      return;
    }

    if (el.id === 'themeBtn') {
      const dark = document.body.classList.contains('th-dark');
      S.settings.theme = dark ? 'light' : 'dark';
      render();
      api('PUT', '/api/settings', { theme: S.settings.theme }).catch((e) => toast(e.message));
      return;
    }

    const act = el.dataset.act;
    try {
      if (act === 'expand') {
        ui.expanded[el.dataset.zone] = !ui.expanded[el.dataset.zone];
        render();
      } else if (act === 'toggle') {
        const d = S.devices[el.dataset.id];
        const next = !(d.caps.onoff === true);
        d.caps.onoff = next; render();
        await api('POST', `/api/devices/${encodeURIComponent(d.id)}/capability`, { capabilityId: 'onoff', value: next });
      } else if (act === 'lights-zone' || act === 'lights-all') {
        const on = el.dataset.on === 'true';
        const r = await api('POST', '/api/lights', { zoneId: act === 'lights-zone' ? el.dataset.zone : null, on });
        if (r.failed) toast(`${r.failed} van de ${r.count} lampen reageerden niet`);
      } else if (act === 'covers-zone' || act === 'covers-all') {
        const r = await api('POST', '/api/covers', { zoneId: act === 'covers-zone' ? el.dataset.zone : null, state: el.dataset.state });
        if (r.failed) toast(`${r.failed} van de ${r.count} screens reageerden niet`);
        else if (act === 'covers-all') toast(el.dataset.state === 'down' ? 'Screens gaan dicht' : 'Screens gaan open');
      } else if (act === 'temp') {
        const id = S.roles.thermostat;
        const d = S.devices[id];
        const m = d.meta.target_temperature || {};
        let t = (d.caps.target_temperature ?? 19) + Number(el.dataset.delta);
        if (m.min != null) t = Math.max(m.min, t);
        if (m.max != null) t = Math.min(m.max, t);
        d.caps.target_temperature = t; render();
        clearTimeout(ui.tempTimer);
        ui.tempTimer = setTimeout(() => {
          api('POST', `/api/devices/${encodeURIComponent(id)}/capability`, { capabilityId: 'target_temperature', value: t })
            .catch((e) => toast(e.message));
        }, 700);
      }
    } catch (e) {
      toast(e.message);
    }
  });

  // ---------- klok ----------
  function tick() {
    const now = new Date();
    const h = now.getHours();
    $('#greeting').textContent = h < 6 ? 'Goedenacht' : h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond';
    const date = now.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
    const time = now.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
    $('#clock').textContent = `${date.charAt(0).toUpperCase()}${date.slice(1)} · ${time}`;
    if (S.settings.theme === 'auto') applyTheme();
  }

  tick();
  setInterval(tick, 15000);
  setInterval(() => { if (ui.tab === 'energie') loadHistory(); }, 5 * 60 * 1000);
  api('GET', '/api/state').then((st) => { Object.assign(S, st); render(); }).catch(() => {});
  connect();
})();
