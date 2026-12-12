// Gezinsplanner: profielen, taken met punten, routines, spaardoelen, weekmenu, lijsten, briefjes en pincode.
// Alles staat in één bestand in de datamap (family.json) en wordt bij elke wijziging veilig weggeschreven.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { httpError } = require('./homey');

const TZ = process.env.TZ || 'Europe/Amsterdam';
const uid = () => crypto.randomBytes(6).toString('base64url');

// Datum als JJJJ-MM-DD in Nederlandse tijd
function today(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function weekday(dateStr) {
  return new Date(`${dateStr}T12:00:00Z`).getUTCDay(); // 0 = zondag
}
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const text = (s, max = 120) => String(s ?? '').trim().slice(0, max);

const RANKS = [[1, 'Rookie'], [3, 'Pro'], [6, 'Elite'], [10, 'Legend']];
const XP_PER_LEVEL = 50;

function defaults() {
  return {
    v: 1,
    profiles: [
      { id: 'erik', name: 'Erik', color: '#EA580C', role: 'parent' },
      { id: 'pauline', name: 'Pauline', color: '#DB2777', role: 'parent' },
      { id: 'joost', name: 'Joost', color: '#2563EB', role: 'child' },
    ],
    calendars: { erik: '', pauline: '', samen: '', joost: '' },
    afvalUrl: '',
    extraCals: [],
    tasks: [
      { id: 't-bed', title: 'Bed opmaken', who: 'joost', icon: 'bed', points: 2, days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 't-tafel', title: 'Tafel dekken', who: 'joost', icon: 'plate', points: 3, days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 't-hond', title: 'Hond eten geven', who: 'joost', icon: 'dog', points: 2, days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 't-vaat', title: 'Vaatwasser uitruimen', who: 'erik', icon: 'plate', points: 2, days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 't-was', title: 'Was opvouwen', who: 'pauline', icon: 'shirt', points: 3, days: [1, 3, 5] },
    ],
    routines: [
      {
        id: 'r-ochtend', title: 'Ochtend-run', who: 'joost', part: 'ochtend', bonus: 5, days: [1, 2, 3, 4, 5],
        steps: [{ id: 's1', title: 'Aankleden' }, { id: 's2', title: 'Ontbijten' }, { id: 's3', title: 'Tanden poetsen' }, { id: 's4', title: 'Schooltas pakken' }, { id: 's5', title: 'Jas en schoenen aan' }],
      },
      {
        id: 'r-avond', title: 'Avond-run', who: 'joost', part: 'avond', bonus: 5, days: [0, 1, 2, 3, 4, 5, 6],
        steps: [{ id: 's1', title: 'Kamer opruimen' }, { id: 's2', title: 'Douchen' }, { id: 's3', title: 'Tas klaarzetten' }, { id: 's4', title: 'Tanden poetsen' }, { id: 's5', title: 'Lezen in bed' }],
      },
    ],
    done: {}, // datum -> taakId -> { status: 'pending'|'approved', at }
    routineDone: {}, // datum -> routineId -> { steps: [], bonus: bool }
    points: { erik: 0, pauline: 0, joost: 0 }, // te besteden punten
    xp: { erik: 0, pauline: 0, joost: 0 }, // totaal ooit verdiend (voor levels)
    history: [], // laatste 200 puntenmutaties
    goals: [],
    menu: {}, // datum -> { dish, cook }
    lists: [
      { id: 'l-boodschappen', name: 'Boodschappen', items: [] },
      { id: 'l-verlanglijst', name: 'Verlanglijst', items: [] },
      { id: 'l-inpaklijst', name: 'Inpaklijst', items: [] },
    ],
    notes: [],
    badges: { joost: [] },
    settings: { approve: true, pinHash: null },
  };
}

class FamilyStore extends EventEmitter {
  constructor({ dataDir, log = console }) {
    super();
    this.file = path.join(dataDir, 'family.json');
    this.log = log;
    this.data = this.load();
    this.tokens = new Map(); // pincode-sessies: token -> verloopt
  }

  load() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { ...defaults(), ...d, settings: { ...defaults().settings, ...(d.settings || {}) } };
    } catch (e) {
      return defaults();
    }
  }

  save() {
    // Oude dagen opruimen (ouder dan 60 dagen), zodat het bestand klein blijft
    const cutoff = addDays(today(), -60);
    for (const key of ['done', 'routineDone', 'menu']) {
      for (const d of Object.keys(this.data[key])) if (d < cutoff) delete this.data[key][d];
    }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.log.warn(`[gezin] kon niet opslaan (${err.code || err.message})`);
    }
    this.emit('change');
  }

  // ---------- pincode ----------
  pinSet() { return !!this.data.settings.pinHash; }

  hashPin(pin, salt = crypto.randomBytes(8).toString('hex')) {
    return `${salt}:${crypto.scryptSync(String(pin), salt, 32).toString('hex')}`;
  }

  verifyPin(pin) {
    if (!this.pinSet()) return this.newToken();
    const [salt, hash] = this.data.settings.pinHash.split(':');
    const test = crypto.scryptSync(String(pin || ''), salt, 32).toString('hex');
    if (!crypto.timingSafeEqual(Buffer.from(test), Buffer.from(hash))) throw httpError(403, 'Verkeerde pincode');
    return this.newToken();
  }

  newToken() {
    const t = crypto.randomBytes(18).toString('base64url');
    const now = Date.now();
    for (const [k, exp] of this.tokens) if (exp < now) this.tokens.delete(k);
    this.tokens.set(t, now + 10 * 60000); // 10 minuten geldig
    return t;
  }

  // Beschermde acties: zonder ingestelde pincode altijd toegestaan
  requirePin(token) {
    if (!this.pinSet()) return;
    const exp = token && this.tokens.get(token);
    if (!exp || exp < Date.now()) throw httpError(401, 'Pincode nodig');
    this.tokens.set(token, Date.now() + 10 * 60000);
  }

  // ---------- helpers ----------
  profile(id) {
    const p = this.data.profiles.find((x) => x.id === id);
    if (!p) throw httpError(400, 'Onbekend gezinslid');
    return p;
  }

  addPoints(who, amount, reason) {
    if (!(who in this.data.points)) { this.data.points[who] = 0; this.data.xp[who] = 0; }
    this.data.points[who] = Math.max(0, this.data.points[who] + amount);
    if (amount > 0) this.data.xp[who] += amount;
    this.data.history.unshift({ who, amount, reason, at: new Date().toISOString() });
    this.data.history.length = Math.min(this.data.history.length, 200);
  }

  tasksFor(date) {
    const wd = weekday(date);
    return this.data.tasks.filter((t) => (t.date ? t.date === date : (t.days || []).includes(wd)));
  }

  routinesFor(date) {
    const wd = weekday(date);
    return this.data.routines.filter((r) => (r.days || []).includes(wd));
  }

  level(who) {
    const xp = this.data.xp[who] || 0;
    const lvl = Math.floor(xp / XP_PER_LEVEL) + 1;
    let rank = RANKS[0][1];
    let next = null;
    for (const [from, name] of RANKS) { if (lvl >= from) rank = name; else if (!next) next = name; }
    return { level: lvl, rank, rankNext: next, xp, xpInLevel: xp % XP_PER_LEVEL, xpPerLevel: XP_PER_LEVEL };
  }

  // Dagen op rij waarop alle taken van iemand gedaan zijn (vandaag telt mee als die al compleet is)
  streak(who) {
    let n = 0;
    let d = today();
    for (let i = 0; i < 60; i++) {
      const tasks = this.tasksFor(d).filter((t) => t.who === who);
      const done = this.data.done[d] || {};
      const complete = tasks.length > 0 && tasks.every((t) => done[t.id]);
      if (complete) n++;
      else if (i > 0) break;
      d = addDays(d, -1);
    }
    return n;
  }

  // ---------- overzicht voor de webapp ----------
  snapshot(date = today(), { keyUploaded = false } = {}) {
    if (!validDate(date)) date = today();
    const done = this.data.done[date] || {};
    const rdone = this.data.routineDone[date] || {};
    const monday = addDays(date, -((weekday(date) + 6) % 7));
    const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    return {
      date,
      profiles: this.data.profiles,
      tasks: this.tasksFor(date).map((t) => ({ ...t, status: done[t.id] ? done[t.id].status : null })),
      routines: this.routinesFor(date).map((r) => ({ ...r, doneSteps: (rdone[r.id] || {}).steps || [], bonusGiven: !!(rdone[r.id] || {}).bonus })),
      allTasks: this.data.tasks,
      allRoutines: this.data.routines,
      points: this.data.points,
      levels: Object.fromEntries(this.data.profiles.map((p) => [p.id, this.level(p.id)])),
      streaks: Object.fromEntries(this.data.profiles.map((p) => [p.id, this.streak(p.id)])),
      // punten verdiend deze week (vanaf maandag), voor het scorebord
      weekPoints: Object.fromEntries(this.data.profiles.map((p) => [p.id, (this.data.history || []).filter((h) => h.who === p.id && h.amount > 0 && String(h.at).slice(0, 10) >= monday).reduce((t, h) => t + h.amount, 0)])),
      goals: this.data.goals,
      menu: week.map((d) => ({ date: d, ...(this.data.menu[d] || {}) })),
      lists: this.data.lists,
      notes: this.data.notes.slice(0, 20),
      badges: this.badges('joost'),
      settings: {
        approve: this.data.settings.approve,
        pinSet: this.pinSet(),
        calendars: this.data.calendars,
        afvalUrl: this.data.afvalUrl,
        extraCals: this.data.extraCals || [],
        keyUploaded,
      },
    };
  }

  // Achievements van Joost, berekend uit wat er gebeurd is
  badges(who) {
    const xp = this.data.xp[who] || 0;
    const streak = this.streak(who);
    const allDone = Object.values(this.data.done).reduce((n, day) => n + Object.keys(day).filter((id) => {
      const t = this.data.tasks.find((x) => x.id === id);
      return t && t.who === who;
    }).length, 0);
    const routines = Object.values(this.data.routineDone).reduce((n, day) => n + Object.values(day).filter((r) => r.bonus).length, 0);
    return [
      { id: 'eerste', name: 'Eerste missie', icon: 'trophy', got: allDone >= 1 },
      { id: 'vroeg', name: 'Vroege vogel', icon: 'sunrise', got: routines >= 3 },
      { id: 'streak3', name: '3 dagen op rij', icon: 'flame', got: streak >= 3 },
      { id: 'streak7', name: '7 dagen op rij', icon: 'flame', got: streak >= 7 },
      { id: 'xp100', name: '100 XP', icon: 'star', got: xp >= 100 },
      { id: 'legend', name: 'Legend', icon: 'crown', got: xp >= 9 * XP_PER_LEVEL },
    ];
  }

  // ---------- taken ----------
  toggleTask(id, date) {
    if (!validDate(date)) throw httpError(400, 'Ongeldige datum');
    const t = this.data.tasks.find((x) => x.id === id);
    if (!t) throw httpError(404, 'Onbekende taak');
    const day = (this.data.done[date] = this.data.done[date] || {});
    const cur = day[id];
    if (cur) {
      if (cur.status === 'approved' && t.points) this.addPoints(t.who, -t.points, `${t.title} teruggedraaid`);
      delete day[id];
    } else {
      const needApproval = this.data.settings.approve && this.profile(t.who).role === 'child' && t.points > 0;
      day[id] = { status: needApproval ? 'pending' : 'approved', at: new Date().toISOString() };
      if (!needApproval && t.points) this.addPoints(t.who, t.points, t.title);
    }
    this.save();
    return day[id] || null;
  }

  approveTask(id, date, ok = true) {
    const day = this.data.done[date] || {};
    const cur = day[id];
    const t = this.data.tasks.find((x) => x.id === id);
    if (!cur || !t) throw httpError(404, 'Niets om goed te keuren');
    if (ok && cur.status === 'pending') {
      cur.status = 'approved';
      if (t.points) this.addPoints(t.who, t.points, t.title);
    } else if (!ok) {
      if (cur.status === 'approved' && t.points) this.addPoints(t.who, -t.points, `${t.title} afgekeurd`);
      delete day[id];
    }
    this.save();
  }

  // Alles wat nog op goedkeuring wacht (laatste 7 dagen)
  pending() {
    const out = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(today(), -i);
      for (const [id, v] of Object.entries(this.data.done[d] || {})) {
        if (v.status !== 'pending') continue;
        const t = this.data.tasks.find((x) => x.id === id);
        if (t) out.push({ date: d, id, title: t.title, who: t.who, points: t.points });
      }
    }
    return out;
  }

  // ---------- routines ----------
  toggleStep(routineId, stepId, date) {
    if (!validDate(date)) throw httpError(400, 'Ongeldige datum');
    const r = this.data.routines.find((x) => x.id === routineId);
    if (!r || !r.steps.some((s) => s.id === stepId)) throw httpError(404, 'Onbekende stap');
    const day = (this.data.routineDone[date] = this.data.routineDone[date] || {});
    const st = (day[routineId] = day[routineId] || { steps: [], bonus: false });
    st.steps = st.steps.includes(stepId) ? st.steps.filter((s) => s !== stepId) : [...st.steps, stepId];
    const complete = r.steps.every((s) => st.steps.includes(s.id));
    if (complete && !st.bonus && r.bonus) { st.bonus = true; this.addPoints(r.who, r.bonus, `${r.title} voltooid`); }
    if (!complete && st.bonus) { st.bonus = false; this.addPoints(r.who, -r.bonus, `${r.title} niet meer compleet`); }
    this.save();
    return { complete, bonus: st.bonus };
  }

  // ---------- nieuw / bewerken / verwijderen ----------
  createTask(b) {
    const who = this.profile(b.who).id;
    const t = {
      id: `t-${uid()}`, title: text(b.title) || 'Taak', who, icon: text(b.icon, 20) || 'star',
      points: Math.max(0, Math.min(50, Number(b.points) || 0)),
    };
    if (b.repeat === 'once' && validDate(b.date)) t.date = b.date;
    else t.days = Array.isArray(b.days) && b.days.length ? b.days.map(Number).filter((n) => n >= 0 && n <= 6) : [0, 1, 2, 3, 4, 5, 6];
    this.data.tasks.push(t);
    this.save();
    return t;
  }

  createRoutine(b) {
    const who = this.profile(b.who).id;
    const steps = (Array.isArray(b.steps) ? b.steps : []).map((s) => text(s, 60)).filter(Boolean).slice(0, 12)
      .map((title, i) => ({ id: `s${i + 1}`, title }));
    if (!steps.length) throw httpError(400, 'Een routine heeft minstens één stap nodig');
    const r = {
      id: `r-${uid()}`, title: text(b.title) || 'Routine', who, part: b.part === 'avond' ? 'avond' : 'ochtend',
      bonus: Math.max(0, Math.min(50, Number(b.points) || 0)),
      days: Array.isArray(b.days) && b.days.length ? b.days.map(Number) : [0, 1, 2, 3, 4, 5, 6], steps,
    };
    this.data.routines.push(r);
    this.save();
    return r;
  }

  // Bestaande taak, routine of spaardoel aanpassen; voortgang van vandaag blijft staan
  updateItem(kind, id, b) {
    const key = { taak: 'tasks', routine: 'routines', spaardoel: 'goals' }[kind];
    if (!key) throw httpError(400, 'Dit soort kun je niet bewerken');
    const idx = this.data[key].findIndex((x) => x.id === id);
    if (idx < 0) throw httpError(404, 'Niet gevonden');
    const who = Array.isArray(b.who) ? b.who[0] : b.who;
    const cur = this.data[key][idx];
    let fresh;
    // Maak een nieuw object met de bestaande create-regels en zet het op dezelfde plek terug
    const save = this.save;
    this.save = () => {};
    try {
      if (kind === 'taak') fresh = this.createTask({ ...b, who });
      else if (kind === 'routine') fresh = this.createRoutine({ ...b, who });
      else fresh = this.createGoal({ ...b, who });
    } finally { this.save = save; }
    this.data[key] = this.data[key].filter((x) => x.id !== fresh.id);
    if (kind === 'spaardoel') this.data[key] = this.data[key].filter((x) => x.id !== id);
    fresh.id = cur.id;
    if (kind === 'routine') {
      // Stap-id's behouden waar de tekst gelijk is, zodat afgevinkte stappen blijven kloppen
      fresh.steps = fresh.steps.map((s, i) => {
        const same = cur.steps.find((c) => c.title === s.title);
        return { id: same ? same.id : `s${Date.now().toString(36)}${i}`, title: s.title };
      });
    }
    if (kind === 'spaardoel') this.data[key].push(fresh); else this.data[key].splice(idx, 1, fresh);
    this.save();
    return fresh;
  }

  createGoal(b) {
    const g = { id: `g-${uid()}`, who: this.profile(b.who).id, title: text(b.title) || 'Beloning', target: Math.max(1, Math.min(10000, Number(b.points) || 50)) };
    this.data.goals = this.data.goals.filter((x) => x.who !== g.who); // één doel per persoon
    this.data.goals.push(g);
    this.save();
    return g;
  }

  redeemGoal(id) {
    const g = this.data.goals.find((x) => x.id === id);
    if (!g) throw httpError(404, 'Onbekend spaardoel');
    if ((this.data.points[g.who] || 0) < g.target) throw httpError(400, 'Nog niet genoeg punten');
    this.addPoints(g.who, -g.target, `Ingewisseld: ${g.title}`);
    this.data.goals = this.data.goals.filter((x) => x.id !== id);
    this.save();
  }

  remove(kind, id) {
    const key = { task: 'tasks', routine: 'routines', goal: 'goals', list: 'lists', note: 'notes' }[kind];
    if (!key) throw httpError(400, 'Onbekend soort');
    const before = this.data[key].length;
    this.data[key] = this.data[key].filter((x) => x.id !== id);
    if (this.data[key].length === before) throw httpError(404, 'Niet gevonden');
    this.save();
  }

  // ---------- menu, lijsten, briefjes ----------
  setMenu(date, dish, cook) {
    if (!validDate(date)) throw httpError(400, 'Ongeldige datum');
    if (!text(dish)) delete this.data.menu[date];
    else this.data.menu[date] = { dish: text(dish, 80), cook: text(cook, 20) };
    this.save();
  }

  createList(name) {
    const l = { id: `l-${uid()}`, name: text(name, 40) || 'Lijst', items: [] };
    this.data.lists.push(l);
    this.save();
    return l;
  }

  list(id) {
    const l = this.data.lists.find((x) => x.id === id);
    if (!l) throw httpError(404, 'Onbekende lijst');
    return l;
  }

  addItems(listId, texts) {
    const l = this.list(listId);
    const items = (Array.isArray(texts) ? texts : [texts]).map((t) => text(t, 80)).filter(Boolean).slice(0, 50);
    for (const t of items) {
      if (!l.items.some((i) => !i.done && i.text.toLowerCase() === t.toLowerCase())) l.items.push({ id: uid(), text: t, done: false });
    }
    this.save();
  }

  toggleItem(listId, itemId) {
    const it = this.list(listId).items.find((i) => i.id === itemId);
    if (!it) throw httpError(404, 'Onbekend item');
    it.done = !it.done;
    this.save();
  }

  clearDone(listId) {
    const l = this.list(listId);
    l.items = l.items.filter((i) => !i.done);
    this.save();
  }

  addNote(who, body) {
    this.profile(who);
    if (!text(body, 280)) throw httpError(400, 'Leeg briefje');
    this.data.notes.unshift({ id: uid(), who, text: text(body, 280), at: new Date().toISOString() });
    this.data.notes.length = Math.min(this.data.notes.length, 50);
    this.save();
  }

  // ---------- instellingen ----------
  updateSettings(b) {
    if (typeof b.approve === 'boolean') this.data.settings.approve = b.approve;
    if (b.calendars && typeof b.calendars === 'object') {
      for (const k of Object.keys(this.data.calendars)) {
        if (k in b.calendars) this.data.calendars[k] = text(b.calendars[k], 200);
      }
    }
    if (typeof b.afvalUrl === 'string') {
      const u = text(b.afvalUrl, 500).replace(/^webcal:/i, 'https:');
      if (u && !/^https?:\/\//i.test(u)) throw httpError(400, 'De afvalkalender moet een http(s)- of webcal-link zijn');
      this.data.afvalUrl = u;
    }
    if (Array.isArray(b.extraCals)) {
      const known = new Set(this.data.profiles.map((p) => p.id).concat('samen'));
      this.data.extraCals = b.extraCals.slice(0, 10).map((x) => {
        const url = text(x.url, 500).replace(/^webcal:/i, 'https:');
        if (!/^https?:\/\//i.test(url)) throw httpError(400, `De link van "${text(x.name, 40) || 'agenda'}" moet beginnen met https:// of webcal://`);
        if (!known.has(x.who)) throw httpError(400, 'Kies bij wie de agenda hoort');
        return { id: text(x.id, 20) || uid(), name: text(x.name, 40) || 'Agenda', url, who: x.who };
      });
    }
    if (b.newPin !== undefined) {
      if (b.newPin === '' || b.newPin === null) this.data.settings.pinHash = null;
      else if (/^\d{4,8}$/.test(String(b.newPin))) this.data.settings.pinHash = this.hashPin(b.newPin);
      else throw httpError(400, 'Een pincode bestaat uit 4 tot 8 cijfers');
    }
    if (Array.isArray(b.profiles)) {
      for (const p of b.profiles) {
        const cur = this.data.profiles.find((x) => x.id === p.id);
        if (cur && /^#[0-9a-f]{6}$/i.test(p.color || '')) cur.color = p.color;
        if (cur && text(p.name, 30)) cur.name = text(p.name, 30);
      }
    }
    this.save();
  }
}

module.exports = { FamilyStore, today, addDays, weekday };
