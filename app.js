'use strict';

// name: [starting weight (kg), rest (seconds)]
const EXERCISES = {
  'Squat': [20, 150], 'Stiff-legged deadlift': [20, 150], 'Leg press': [40, 150],
  'Lying leg curl': [15, 90], 'Calf raise': [20, 90], 'Bench press': [20, 150],
  'Overhead press': [20, 150], 'Horizontal row': [20, 120], 'Pull-up': [0, 150],
  'Pulldown': [25, 120], 'Barbell curl': [10, 90], 'Triceps pushdown': [10, 90],
};
const PLANS = {
  lower: { name: 'Lower body', list: [['Squat', 2], ['Stiff-legged deadlift', 2], ['Leg press', 1], ['Lying leg curl', 1], ['Calf raise', 2]] },
  upper: { name: 'Upper body', list: [['Bench press', 2], ['Pull-up', 2], ['Horizontal row', 2], ['Overhead press', 2], ['Triceps pushdown', 2]] },
  fullA: { name: 'Full body A', list: [['Squat', 2], ['Stiff-legged deadlift', 2], ['Bench press', 2], ['Horizontal row', 2], ['Barbell curl', 2]] },
  fullB: { name: 'Full body B', list: [['Leg press', 2], ['Lying leg curl', 2], ['Overhead press', 2], ['Pull-up', 2], ['Triceps pushdown', 2]] },
};
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const weekday = s => (fromIso(s).getDay() + 6) % 7; // Monday = 0
const nice = s => fromIso(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

// ---------- storage ----------
const KEY = 'tracker.v1';
function fresh() {
  return {
    workouts: {}, sets: {}, owner: null,
    plan: { days: ['fullA', '', 'lower', '', 'upper', '', ''], start: iso(new Date()), updated_at: 0, dirty: false },
  };
}
let db = fresh();
try { db = Object.assign(db, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) { console.warn(e); }
let saveFailed = false;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); saveFailed = false; }
  catch (e) { saveFailed = true; }
}
function put(table, row) {
  row.updated_at = Date.now(); row.dirty = true;
  db[table][row.id] = row; save(); queueSync();
}

// ---------- queries ----------
const live = table => Object.values(db[table]).filter(r => !r.deleted);
const setsOf = id => live('sets').filter(s => s.workout_id === id).sort((a, b) => a.set_no - b.set_no || a.updated_at - b.updated_at);
// The saved workout for a date wins over the weekly schedule. One workout per date.
function workoutOn(date) {
  const found = live('workouts').filter(w => w.date === date)
    .sort((a, b) => setsOf(b.id).length - setsOf(a.id).length || b.updated_at - a.updated_at)[0];
  if (found) return found;
  const template = date >= db.plan.start ? db.plan.days[weekday(date)] : '';
  return { id: null, date, template, note: '' };
}
// The day's exercises in order: a saved custom list wins over the workout's default list.
function exerciseList(w) {
  const tpl = PLANS[w.template]?.list || [];
  const names = Array.isArray(w.exercises) ? [...w.exercises] : tpl.map(x => x[0]);
  for (const name of w.id ? setsOf(w.id).map(s => s.exercise) : [])
    if (!names.includes(name)) names.push(name);
  return names.map(n => [n, tpl.find(x => x[0] === n)?.[1] ?? 2]);
}
// Built-in exercises first, then any you have added yourself (found in your log, so they sync too).
function knownExercises() {
  const own = new Set();
  for (const s of live('sets')) own.add(s.exercise);
  for (const w of live('workouts')) if (Array.isArray(w.exercises)) w.exercises.forEach(n => own.add(n));
  return [...Object.keys(EXERCISES), ...[...own].filter(n => !EXERCISES[n]).sort((a, b) => a.localeCompare(b))];
}
function statusOf(date) {
  const w = workoutOn(date);
  if (w.id && setsOf(w.id).length) return 'done';
  if (!exerciseList(w).length) return '';
  return date < iso(new Date()) ? 'missed' : 'planned';
}
function ensureWorkout(date, template) {
  const w = workoutOn(date);
  if (w.id) return w;
  // The date is the id, so two devices can never create two workouts for one day.
  const row = { id: date, date, template: template ?? w.template, note: '', exercises: null, deleted: false };
  put('workouts', row);
  return row;
}
function setTemplate(date, template) {
  const w = ensureWorkout(date, template);
  w.template = template; w.exercises = null; put('workouts', w);
}
function saveOrder(names) {
  const w = ensureWorkout(ui.date);
  w.exercises = names; put('workouts', w);
}
// Sets from the most recent earlier day on which this exercise was logged.
function lastTime(exercise, before) {
  const dated = live('sets').filter(s => s.exercise === exercise)
    .map(s => ({ s, date: db.workouts[s.workout_id]?.date }))
    .filter(x => x.date && x.date < before);
  const latest = dated.map(x => x.date).sort().pop();
  return latest ? { date: latest, sets: dated.filter(x => x.date === latest).map(x => x.s).sort((a, b) => a.set_no - b.set_no) } : null;
}

// ---------- screens ----------
const ui = { tab: 'today', date: iso(new Date()), month: iso(new Date()).slice(0, 7), drafts: {}, editing: {}, open: {}, finished: {}, scrollTo: null, message: '' };
const view = document.getElementById('view');
let drag = null;
const options = (selected) => `<option value="">Rest day</option>` +
  Object.entries(PLANS).map(([k, p]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${p.name}</option>`).join('');

function draftFor(exercise, done, last) {
  const k = `${ui.date}|${exercise}`;
  if (!ui.drafts[k]) {
    const ref = last?.sets[done.length] || done[done.length - 1] || last?.sets[last.sets.length - 1];
    ui.drafts[k] = ref ? { weight: ref.weight, reps: ref.reps, rir: ref.rir }
      : { weight: EXERCISES[exercise]?.[0] ?? 0, reps: 8, rir: 2 };
  }
  return ui.drafts[k];
}
function stepper(exercise, field, label) {
  const d = ui.drafts[`${ui.date}|${exercise}`];
  const a = `data-ex="${esc(exercise)}" data-field="${field}"`;
  return `<div><div class="label">${label}</div><div class="step">
    <button data-act="step" data-dir="-1" ${a} aria-label="Less ${label}">−</button>
    <input type="number" inputmode="decimal" min="0" value="${d[field]}" ${a} aria-label="${esc(exercise)} ${label}">
    <button data-act="step" data-dir="1" ${a} aria-label="More ${label}">+</button></div></div>`;
}
// Which exercise card is open: the one you tapped, or else the first one not finished yet.
function openExercise(list, sets) {
  if (ui.date in ui.open) return ui.open[ui.date];
  const fin = ui.finished[ui.date] || [];
  return list.find(([n, t]) => !fin.includes(n) && sets.filter(s => s.exercise === n).length < t)?.[0] ?? '';
}
function exerciseCard(exercise, target, done, open) {
  const a = `data-ex="${esc(exercise)}"`;
  const finished = (ui.finished[ui.date] || []).includes(exercise);
  const head = `<div class="head">
      <button class="title" data-act="openEx" ${a} aria-expanded="${open}"><h2>${esc(exercise)}</h2>
        <span class="muted">${finished ? '<b class="ok">✓</b> ' : ''}${done.length} of ${target} sets${finished ? ' · done' : ''}</span></button>
      <button data-act="dropEx" ${a} aria-label="Remove ${esc(exercise)} from this workout">✕</button>
      <span class="grip" title="Press and drag to reorder" aria-hidden="true">≡</span></div>`;
  if (!open) return `<section class="card closed" ${a}>${head}</section>`;
  const last = lastTime(exercise, ui.date);
  draftFor(exercise, done, last);
  const ready = last && last.sets.every(s => s.rir >= 2);
  return `<section class="card" ${a}>
    ${head}
    <div class="muted">5–10 reps per set</div>
    ${last ? `<div class="muted">Last (${esc(last.date)}): ${last.sets.map(s => `${s.weight} kg × ${s.reps}`).join(', ')}</div>` : '<div class="muted">First time: start light.</div>'}
    ${ready ? '<div class="hint">You had 2+ reps in reserve last time. If form was good, add a little weight.</div>' : ''}
    ${done.map((s, i) => `<div class="logged"><span>Set ${i + 1}: <b>${s.weight} kg × ${s.reps}</b> · ${s.rir} in reserve</span>
      <span><button data-act="edit" data-id="${esc(s.id)}">Edit</button><button data-act="remove" data-id="${esc(s.id)}" aria-label="Delete set ${i + 1}">✕</button></span></div>`).join('')}
    <div class="row">${stepper(exercise, 'weight', 'kg')}${stepper(exercise, 'reps', 'reps')}</div>
    <div class="row">${stepper(exercise, 'rir', 'reps in reserve')}
      <button class="primary" data-act="log" ${a} style="align-self:end">${ui.editing[`${ui.date}|${exercise}`] ? 'Save change' : done.length >= target ? 'Add extra set' : 'Log set'}</button></div>
    <div class="row"><button class="finish" data-act="finishEx" ${a} aria-label="Done with ${esc(exercise)}, go to the next exercise">✓ Done</button></div>
  </section>`;
}
function todayScreen() {
  const w = workoutOn(ui.date);
  const sets = w.id ? setsOf(w.id) : [];
  const list = exerciseList(w), open = openExercise(list, sets);
  ui.open[ui.date] = open; // keep it open until you tap Done or another card
  const isToday = ui.date === iso(new Date());
  return `<h1>${isToday ? 'Today' : 'Workout'}</h1><div class="muted">${nice(ui.date)}</div>
    ${isToday ? '' : '<div class="row"><button data-act="goToday">Back to today</button></div>'}
    <div class="row"><select data-change="template" aria-label="Workout for this day">${options(w.template)}</select></div>
    ${list.length ? '' : '<p>Rest day. Choose a workout above if you want to train.</p>'}
    <div id="exlist">${list.map(([name, n]) => exerciseCard(name, n, sets.filter(s => s.exercise === name), name === open)).join('')}</div>
    <div class="row"><select data-change="addExercise" aria-label="Add an exercise"><option value="">+ Add an exercise</option>
      ${knownExercises().filter(n => !list.some(x => x[0] === n)).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}
      <option value="__new">+ New exercise…</option></select></div>
    <div class="row"><input data-change="note" placeholder="Note (soreness, form…)" value="${esc(w.note)}" aria-label="Workout note"></div>
    ${list.length ? '<div class="row"><button class="primary" data-act="complete">Complete workout</button></div>' : ''}
    ${list.length || w.note ? '<div class="row"><button class="danger" data-act="clearDay">Delete this workout</button></div>' : ''}`;
}
function calendarScreen() {
  const [y, m] = ui.month.split('-').map(Number);
  const blanks = weekday(`${ui.month}-01`), count = new Date(y, m, 0).getDate();
  let cells = DAYS.map(d => `<span>${d.slice(0, 2)}</span>`).join('') + '<span></span>'.repeat(blanks);
  for (let d = 1; d <= count; d++) {
    const date = `${ui.month}-${pad(d)}`, s = statusOf(date);
    const mark = { done: '✓', planned: '●', missed: 'missed' }[s] || '';
    cells += `<button class="${s} ${date === iso(new Date()) ? 'today' : ''} ${date === ui.date ? 'sel' : ''}" data-act="pick" data-date="${date}" aria-label="${nice(date)} ${s}">${d}<small>${mark}</small></button>`;
  }
  const w = workoutOn(ui.date), has = w.id && setsOf(w.id).length;
  return `<div class="row"><button data-act="month" data-dir="-1" aria-label="Previous month">‹</button>
    <h1 style="flex:3;text-align:center">${new Date(y, m - 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h1>
    <button data-act="month" data-dir="1" aria-label="Next month">›</button></div>
    <div class="cal">${cells}</div>
    <div class="muted" style="margin-top:8px">✓ done · ● planned · missed</div>
    <section class="card"><h2>${nice(ui.date)}</h2>
      <div>${PLANS[w.template]?.name || 'Rest day'}${has ? ` · ${setsOf(w.id).length} sets logged` : ''}</div>
      ${w.note ? `<div class="muted">${esc(w.note)}</div>` : ''}
      <div class="row"><button class="primary" data-act="open">Open workout</button></div>
      ${!has && exerciseList(w).length ? `<div class="label">Move this session to</div>
        <div class="row"><input type="date" id="moveTo" aria-label="New date"><button data-act="move">Move</button></div>` : ''}
    </section>
    <div class="row"><button data-act="calToday">Today</button></div>`;
}
function settingsScreen() {
  const c = config(), signedIn = !!session;
  return `<h1>Settings</h1>
    <section class="card"><h2>Weekly schedule</h2>
      ${DAYS.map((d, i) => `<div class="row"><span>${d}</span><select data-change="schedule" data-day="${i}" aria-label="${d}">${options(db.plan.days[i])}</select></div>`).join('')}
    </section>
    <section class="card"><h2>Sync between devices</h2>
      <div class="muted">Optional. Follow README.md first. Until then your log stays on this device.</div>
      <div class="row"><input id="url" placeholder="Supabase project URL" value="${esc(c.url)}" aria-label="Supabase project URL"></div>
      <div class="row"><input id="key" placeholder="Publishable (anon) key" value="${esc(c.key)}" aria-label="Publishable key"></div>
      <div class="row"><button data-act="connect">Save connection</button></div>
      ${!client ? '' : signedIn ? `<p>Signed in as ${esc(session.user.email)}</p><div class="row"><button class="primary" data-act="sync">Sync now</button><button data-act="signOut">Sign out</button></div>`
        : `<div class="row"><input id="email" type="email" autocomplete="username" placeholder="Email" aria-label="Email"></div>
           <div class="row"><input id="password" type="password" autocomplete="current-password" placeholder="Password" aria-label="Password"></div>
           <div class="row"><button class="primary" data-act="signIn">Sign in</button></div>`}
      <p class="muted" role="status">${esc(ui.message)}</p>
    </section>
    <section class="card"><h2>Backup</h2><div class="row"><button data-act="export">Export CSV</button></div></section>`;
}
function render() {
  if (drag) return; // redrawn when the drag ends
  view.innerHTML = (saveFailed ? '<p style="color:var(--warn)">This browser is not saving your data. Export a backup.</p>' : '') +
    ({ today: todayScreen, calendar: calendarScreen, settings: settingsScreen })[ui.tab]();
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === ui.tab ? 'page' : 'false'));
  if (ui.scrollTo) {
    const el = ui.scrollTo === '__complete' ? document.querySelector('[data-act=complete]')
      : [...document.querySelectorAll('#exlist .card')].find(c => c.dataset.ex === ui.scrollTo);
    ui.scrollTo = null;
    el?.scrollIntoView({ block: el.dataset.act ? 'center' : 'start', behavior: 'smooth' });
  }
}

// ---------- rest timer ----------
let timerEnd = 0, timerId = null;
function startTimer(seconds) {
  timerEnd = Date.now() + seconds * 1000;
  clearInterval(timerId); timerId = setInterval(tick, 500); tick();
  document.getElementById('timer').hidden = false;
}
function tick() {
  const left = Math.max(0, Math.ceil((timerEnd - Date.now()) / 1000));
  document.getElementById('timerText').textContent = left ? `Rest ${Math.floor(left / 60)}:${pad(left % 60)}` : 'Rest over. Next set!';
  if (!left) { clearInterval(timerId); navigator.vibrate?.(300); }
}

// ---------- actions ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (field, v) => {
  v = Number.isFinite(v) ? Math.max(0, v) : 0;
  if (field === 'weight') return Math.min(999, Math.round(v * 100) / 100);
  return Math.min(field === 'rir' ? 10 : 100, Math.round(v));
};
const actions = {
  step(el) {
    const d = ui.drafts[`${ui.date}|${el.dataset.ex}`], f = el.dataset.field;
    d[f] = clamp(f, Number(d[f]) + Number(el.dataset.dir) * (f === 'weight' ? 2.5 : 1));
  },
  log(el) {
    const ex = el.dataset.ex, d = ui.drafts[`${ui.date}|${ex}`];
    if (!d.reps) return alert('Enter at least 1 rep.');
    const k = `${ui.date}|${ex}`, old = db.sets[ui.editing[k]];
    delete ui.editing[k];
    if (old && !old.deleted) { put('sets', Object.assign(old, { weight: d.weight, reps: d.reps, rir: d.rir })); return; }
    const w = ensureWorkout(ui.date);
    const no = Math.max(0, ...setsOf(w.id).filter(s => s.exercise === ex).map(s => s.set_no)) + 1;
    put('sets', { id: uid(), workout_id: w.id, exercise: ex, set_no: no, weight: d.weight, reps: d.reps, rir: d.rir, deleted: false });
    if (ui.date === iso(new Date())) startTimer(EXERCISES[ex]?.[1] ?? 120);
  },
  // Load the set into the steppers; the set only changes when saved.
  edit(el) {
    const s = db.sets[el.dataset.id];
    ui.drafts[`${ui.date}|${s.exercise}`] = { weight: s.weight, reps: s.reps, rir: s.rir };
    ui.editing[`${ui.date}|${s.exercise}`] = s.id;
  },
  remove(el) {
    if (!confirm('Delete this set?')) return;
    const s = db.sets[el.dataset.id]; s.deleted = true; put('sets', s);
  },
  dropEx(el) {
    const ex = el.dataset.ex, w = workoutOn(ui.date);
    const done = w.id ? setsOf(w.id).filter(s => s.exercise === ex) : [];
    if (!confirm(done.length ? `Remove ${ex} and delete its ${done.length} logged set(s)?` : `Remove ${ex} from this workout?`)) return;
    for (const s of done) { s.deleted = true; put('sets', s); }
    saveOrder(exerciseList(w).map(x => x[0]).filter(n => n !== ex));
  },
  // Deletes the day's sets and makes it a rest day, so the weekly schedule does not refill it.
  clearDay() {
    const w = workoutOn(ui.date), done = w.id ? setsOf(w.id) : [];
    if (!confirm(`Delete this workout${done.length ? ` and its ${done.length} logged set(s)` : ''}? The day becomes a rest day.`)) return;
    for (const s of done) { s.deleted = true; put('sets', s); }
    const row = ensureWorkout(ui.date);
    Object.assign(row, { template: '', exercises: null, note: '' }); put('workouts', row);
    for (const k of Object.keys(ui.drafts)) if (k.startsWith(ui.date + '|')) delete ui.drafts[k];
    delete ui.open[ui.date]; delete ui.finished[ui.date];
  },
  // Tap a folded card to open it (the open one folds); tap the open one to fold it.
  openEx(el) {
    const ex = el.dataset.ex, w = workoutOn(ui.date);
    const now = openExercise(exerciseList(w), w.id ? setsOf(w.id) : []);
    ui.open[ui.date] = now === ex ? '' : ex;
    if (now !== ex) ui.scrollTo = ex;
  },
  // Finish this exercise (its sets are already saved), fold it and open the next unfinished one.
  finishEx(el) {
    const ex = el.dataset.ex, fin = (ui.finished[ui.date] ||= []);
    if (!fin.includes(ex)) fin.push(ex);
    delete ui.editing[`${ui.date}|${ex}`];
    const names = exerciseList(workoutOn(ui.date)).map(x => x[0]), i = names.indexOf(ex);
    const next = [...names.slice(i + 1), ...names.slice(0, i)].find(n => !fin.includes(n));
    ui.open[ui.date] = next || '';
    ui.scrollTo = next || '__complete';
  },
  // Sets are already saved as they are logged. This wraps up: sync now, celebrate, go to the calendar.
  async complete() {
    const w = workoutOn(ui.date), done = w.id ? setsOf(w.id) : [];
    if (!done.length) return alert('Log at least one set first.');
    actions.stopTimer();
    const box = document.getElementById('done'), text = document.getElementById('doneText');
    const exercises = new Set(done.map(s => s.exercise)).size;
    text.textContent = 'Saving…';
    box.hidden = false; box.classList.remove('play'); void box.offsetWidth; box.classList.add('play');
    let skip; const tapped = new Promise(r => { skip = r; box.onclick = r; });
    clearTimeout(syncTimer);
    const saving = (async () => { while (syncing) await wait(100); await sync(); })();
    await Promise.race([Promise.all([saving, wait(1600)]), tapped]);
    const where = !client || !session ? 'Saved on this device.'
      : ui.message.startsWith('Synced') ? 'Saved and synced.' : 'Saved on this device. It will sync when you are online.';
    text.textContent = `${exercises} exercise${exercises === 1 ? '' : 's'} · ${done.length} set${done.length === 1 ? '' : 's'}. ${where}`;
    await Promise.race([wait(1800), tapped]);
    box.hidden = true; box.onclick = null; skip();
    ui.tab = 'calendar'; ui.month = ui.date.slice(0, 7);
    scrollTo(0, 0);
  },
  stopTimer() { clearInterval(timerId); document.getElementById('timer').hidden = true; },
  goToday() { ui.date = iso(new Date()); },
  calToday() { ui.date = iso(new Date()); ui.month = ui.date.slice(0, 7); },
  month(el) { const [y, m] = ui.month.split('-').map(Number); ui.month = iso(new Date(y, m - 1 + Number(el.dataset.dir), 1)).slice(0, 7); },
  pick(el) { ui.date = el.dataset.date; },
  open() { ui.tab = 'today'; },
  move() {
    const to = document.getElementById('moveTo').value, from = ui.date;
    if (!to || to === from) return alert('Choose a different date.');
    const target = workoutOn(to);
    if (target.id && setsOf(target.id).length) return alert('That day already has logged sets.');
    if (exerciseList(target).length && !confirm(`Replace ${PLANS[target.template]?.name || 'the workout'} on ${nice(to)}?`)) return;
    const src = workoutOn(from), order = Array.isArray(src.exercises) ? [...src.exercises] : null;
    setTemplate(to, src.template);
    if (order) { const t = workoutOn(to); t.exercises = order; put('workouts', t); }
    setTemplate(from, '');
    ui.date = to; ui.month = to.slice(0, 7);
  },
  export() {
    const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [['date', 'workout', 'exercise', 'set', 'weight_kg', 'reps', 'reps_in_reserve', 'note']];
    for (const w of live('workouts').sort((a, b) => a.date.localeCompare(b.date)))
      for (const s of setsOf(w.id)) rows.push([w.date, PLANS[w.template]?.name || '', s.exercise, s.set_no, s.weight, s.reps, s.rir, w.note]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = `training-${iso(new Date())}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  connect() {
    const url = document.getElementById('url').value.trim(), key = document.getElementById('key').value.trim();
    if (!/^https:\/\//.test(url) || !key) { ui.message = 'Enter the https:// project URL and the key.'; return; }
    if (key.startsWith('sb_secret_') || isServiceKey(key)) { ui.message = 'That is a secret key. Use the publishable (anon) key.'; return; }
    try { localStorage.setItem(KEY + '.config', JSON.stringify({ url, key })); } catch (e) { saveFailed = true; }
    ui.message = 'Connection saved.'; connectClient();
  },
  async signIn() {
    const email = document.getElementById('email').value.trim(), password = document.getElementById('password').value;
    const { error } = await client.auth.signInWithPassword({ email, password });
    ui.message = error ? error.message : 'Signed in.';
    render();
  },
  async signOut() { await client.auth.signOut(); ui.message = 'Signed out.'; render(); },
  async sync() { await sync(); },
};
const changes = {
  template(el) { setTemplate(ui.date, el.value); delete ui.open[ui.date]; delete ui.finished[ui.date]; },
  addExercise(el) {
    let name = el.value;
    if (!name) return;
    const names = exerciseList(workoutOn(ui.date)).map(x => x[0]);
    if (name === '__new') {
      name = (prompt('Name of the new exercise (e.g. Hip thrust)') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      if (!name) return;
      // Reuse the existing spelling if it is already known, so history stays together.
      name = knownExercises().find(n => n.toLowerCase() === name.toLowerCase()) || name;
    }
    if (names.includes(name)) return alert(`${name} is already in this workout.`);
    saveOrder([...names, name]);
    ui.open[ui.date] = name; ui.scrollTo = name;
  },
  note(el) { const w = ensureWorkout(ui.date); w.note = el.value; put('workouts', w); },
  schedule(el) {
    db.plan.days[Number(el.dataset.day)] = el.value;
    db.plan.updated_at = Date.now(); db.plan.dirty = true; save(); queueSync();
  },
};
document.addEventListener('click', async e => {
  const el = e.target.closest('button');
  if (!el) return;
  if (el.dataset.tab) {
    ui.tab = el.dataset.tab;
    if (ui.tab === 'today') ui.date = iso(new Date());
    render(); scrollTo(0, 0);
  } else if (actions[el.dataset.act]) {
    await actions[el.dataset.act](el);
    // These keep typed form values on screen.
    if (!['stopTimer', 'export'].includes(el.dataset.act)) render();
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.field) { // typed number: update the draft without redrawing, so the next tap is not lost
    const d = ui.drafts[`${ui.date}|${el.dataset.ex}`], f = el.dataset.field;
    d[f] = clamp(f, parseFloat(el.value)); el.value = d[f];
  } else if (changes[el.dataset.change]) {
    changes[el.dataset.change](el);
    if (el.dataset.change !== 'note') render();
  }
});

// ---------- drag to reorder ----------
// Press the ≡ handle and drag. Cards fold to their titles while you drag, like a playlist.
const orderOf = list => [...list.children].map(c => c.dataset.ex);
function place() {
  const { card, list, y } = drag;
  const next = [...list.children].find(o => o !== card && (r => r.top + r.height / 2)(o.getBoundingClientRect()) > y) || null;
  if (next ? card.nextElementSibling !== next : list.lastElementChild !== card) list.insertBefore(card, next);
  card.style.transform = '';
  card.style.transform = `translateY(${y - drag.grab - card.getBoundingClientRect().top}px)`;
}
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  clearInterval(drag.scroll);
  const names = orderOf(drag.list), changed = names.join('|') !== drag.before;
  drag = null;
  if (changed) saveOrder(names);
  render();
}
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.grip');
  if (!grip || drag) return;
  e.preventDefault();
  const card = grip.closest('.card'), list = card.parentElement;
  list.classList.add('sorting'); card.classList.add('dragging');
  drag = { card, list, id: e.pointerId, y: e.clientY, grab: card.getBoundingClientRect().height / 2, before: orderOf(list).join('|') };
  grip.setPointerCapture(e.pointerId);
  place();
  // Scroll when held near the top or bottom edge.
  drag.scroll = setInterval(() => {
    if (drag.y < 70) scrollBy(0, -8); else if (drag.y > innerHeight - 150) scrollBy(0, 8); else return;
    place();
  }, 16);
});
document.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) { drag.y = e.clientY; place(); } });
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ---------- sync (Supabase) ----------
let client = null, session = null, syncing = false, syncTimer = null;
function config() {
  try { return JSON.parse(localStorage.getItem(KEY + '.config')) || { url: '', key: '' }; } catch (e) { return { url: '', key: '' }; }
}
function isServiceKey(key) {
  try { return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'; } catch (e) { return false; }
}
function connectClient() {
  const c = config();
  if (!c.url || !c.key) return;
  if (!window.supabase) { ui.message = 'Sync library not loaded. Connect to the internet and reload.'; return; }
  try {
    client = window.supabase.createClient(c.url, c.key);
    client.auth.onAuthStateChange((_event, s) => {
      const changed = s?.user.id !== session?.user.id;
      session = s;
      if (changed) { if (ui.tab === 'settings') render(); queueSync(); }
    });
  } catch (e) { client = null; ui.message = e.message; }
}
function queueSync() { clearTimeout(syncTimer); syncTimer = setTimeout(sync, 1500); }
const FIELDS = {
  workouts: ['id', 'date', 'template', 'note', 'exercises', 'deleted', 'updated_at'],
  sets: ['id', 'workout_id', 'exercise', 'set_no', 'weight', 'reps', 'rir', 'deleted', 'updated_at'],
};
const pick = (row, keys) => Object.fromEntries(keys.map(k => [k, row[k]]));
const check = ({ data, error }) => { if (error) throw error; return data; };
async function pullAll(table) {
  const all = [];
  for (let from = 0; ; from += 500) {
    const page = check(await client.from(table).select('*').order('id').range(from, from + 499));
    all.push(...page);
    if (page.length < 500) return all;
  }
}
// Pull first, then push. For each row the newest updated_at wins.
async function sync() {
  if (!client || !session || syncing || !navigator.onLine) return;
  syncing = true;
  let redraw = false;
  try {
    const user = session.user.id;
    if (db.owner && db.owner !== user) throw new Error('This device holds another account\'s log. Sync is blocked.');
    for (const table of ['workouts', 'sets']) {
      for (const remote of await pullAll(table)) {
        const local = db[table][remote.id];
        if (!local || remote.updated_at > local.updated_at) {
          db[table][remote.id] = { ...pick(remote, FIELDS[table]), weight: table === 'sets' ? Number(remote.weight) : undefined, dirty: false };
          redraw = true;
        }
      }
    }
    const plan = check(await client.from('plans').select('*').maybeSingle());
    if (plan && (plan.updated_at > db.plan.updated_at || (plan.updated_at === db.plan.updated_at && plan.start !== db.plan.start))) {
      db.plan = { days: plan.days, start: plan.start, updated_at: plan.updated_at, dirty: false }; redraw = true;
    }
    db.owner = user;
    for (const table of ['workouts', 'sets']) { // workouts first: sets refer to them
      const dirty = Object.values(db[table]).filter(r => r.dirty).map(r => pick(r, FIELDS[table]));
      for (let i = 0; i < dirty.length; i += 500) {
        const batch = dirty.slice(i, i + 500);
        check(await client.from(table).upsert(batch.map(r => ({ ...r, user_id: user }))));
        for (const sent of batch) if (db[table][sent.id].updated_at === sent.updated_at) db[table][sent.id].dirty = false;
      }
    }
    if (db.plan.dirty || !plan) {
      const sent = db.plan.updated_at;
      check(await client.from('plans').upsert({ user_id: user, ...pick(db.plan, ['days', 'start', 'updated_at']) }));
      if (db.plan.updated_at === sent) db.plan.dirty = false;
    }
    save();
    ui.message = `Synced at ${new Date().toLocaleTimeString()}.`;
  } catch (e) {
    ui.message = `Not synced: ${e.message}`;
  } finally {
    syncing = false;
    const typing = ['INPUT', 'SELECT'].includes(document.activeElement?.tagName);
    if (!typing && (redraw || ui.tab === 'settings')) render();
  }
}

addEventListener('online', queueSync);
addEventListener('storage', e => { if (e.key === KEY && e.newValue) { db = JSON.parse(e.newValue); render(); } });
// If the app stays open past midnight, move on to the new day.
let shownToday = iso(new Date());
function rollDay() {
  const now = iso(new Date());
  if (now === shownToday) return;
  if (ui.date === shownToday) { ui.date = now; ui.month = now.slice(0, 7); }
  shownToday = now; render();
}
setInterval(rollDay, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { rollDay(); queueSync(); if (timerEnd > Date.now()) tick(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.warn);
save();
connectClient();
render();
