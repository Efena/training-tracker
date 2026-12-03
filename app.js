'use strict';

// name: [starting weight (kg), rest (seconds)]
const EXERCISES = {
  'Squat': [20, 150], 'Stiff-legged deadlift': [20, 150], 'Leg press': [40, 150],
  'Lying leg curl': [15, 90], 'Calf raise': [20, 90], 'Bench press': [20, 150],
  'Overhead press': [20, 150], 'Horizontal row': [20, 120], 'Pull-up': [0, 150],
  'Pulldown': [25, 120], 'Barbell curl': [10, 90], 'Triceps pushdown': [10, 90],
};
// Default workouts. Once you edit workouts in Settings, your own copy (db.plan.templates) is used instead.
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
const daysAgo = (date, n) => { const d = fromIso(date); d.setDate(d.getDate() - n); return iso(d); };
const weekday = s => (fromIso(s).getDay() + 6) % 7; // Monday = 0
const nice = s => fromIso(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const short = s => fromIso(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const cleanName = v => String(v || '').trim().replace(/\s+/g, ' ').slice(0, 60);

// ---------- storage ----------
const KEY = 'tracker.v1';
function fresh() {
  return {
    workouts: {}, sets: {}, weights: {}, owner: null,
    plan: { days: ['fullA', '', 'lower', '', 'upper', '', ''], start: iso(new Date()), templates: null, updated_at: 0, dirty: false },
  };
}
let db = fresh();
try { db = Object.assign(db, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) { console.warn(e); }
db.weights ||= {};
let saveFailed = false;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); saveFailed = false; }
  catch (e) { saveFailed = true; }
}
function put(table, row) {
  row.updated_at = Date.now(); row.dirty = true;
  db[table][row.id] = row; save(); queueSync();
}
function markPlan() {
  db.plan.updated_at = Date.now(); db.plan.dirty = true; save(); queueSync();
}

// ---------- queries ----------
const live = table => Object.values(db[table]).filter(r => !r.deleted);
const tpls = () => db.plan.templates || PLANS;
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
  const tpl = tpls()[w.template]?.list || [];
  const names = Array.isArray(w.exercises) ? [...w.exercises] : tpl.map(x => x[0]);
  for (const name of w.id ? setsOf(w.id).map(s => s.exercise) : [])
    if (!names.includes(name)) names.push(name);
  return names.map(n => [n, tpl.find(x => x[0] === n)?.[1] ?? 2]);
}
const finishedOf = w => Array.isArray(w.finished) ? w.finished : [];
// Built-in exercises first, then any you have added yourself (found in your log and workouts, so they sync too).
function knownExercises() {
  const own = new Set();
  for (const s of live('sets')) own.add(s.exercise);
  for (const w of live('workouts')) if (Array.isArray(w.exercises)) w.exercises.forEach(n => own.add(n));
  for (const t of Object.values(tpls())) t.list.forEach(x => own.add(x[0]));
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
  const row = { id: date, date, template: template ?? w.template, note: '', exercises: null, finished: null, completed: null, deleted: false };
  put('workouts', row);
  return row;
}
function setTemplate(date, template) {
  const w = ensureWorkout(date, template);
  w.template = template; w.exercises = null; w.finished = null; w.completed = null; put('workouts', w);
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
// Every day this exercise was logged, oldest first, with the heaviest set of the day.
function sessionsOf(exercise) {
  const by = {};
  for (const s of live('sets')) {
    if (s.exercise !== exercise) continue;
    const w = db.workouts[s.workout_id];
    if (w && !w.deleted) (by[w.date] ||= []).push(s);
  }
  return Object.entries(by).sort(([a], [b]) => a.localeCompare(b)).map(([date, sets]) => {
    sets.sort((a, b) => a.set_no - b.set_no);
    const top = Math.max(...sets.map(s => s.weight));
    return { date, sets, top, reps: Math.max(...sets.filter(s => s.weight === top).map(s => s.reps)) };
  });
}

// ---------- screens ----------
const ui = {
  tab: 'today', date: iso(new Date()), month: iso(new Date()).slice(0, 7),
  drafts: {}, editing: {}, open: {}, scrollTo: null, message: '',
  editTpl: null, progEx: null, wkg: null, wdate: null,
  started: {}, pickWorkout: false, // Today: past the overview card into the workout
};
const view = document.getElementById('view');
let drag = null;
const options = (selected) => `<option value="">Rest day</option>` +
  Object.entries(tpls()).map(([k, p]) => `<option value="${esc(k)}" ${k === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
const addOptions = (exclude) => `<option value="">+ Add an exercise</option>
  ${knownExercises().filter(n => !exclude.includes(n)).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}
  <option value="__new">+ New exercise…</option>`;
function askNewExercise() {
  const name = cleanName(prompt('Name of the new exercise (e.g. Hip thrust)'));
  // Reuse the existing spelling if it is already known, so history stays together.
  return name && (knownExercises().find(n => n.toLowerCase() === name.toLowerCase()) || name);
}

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
function openExercise(w, list, sets) {
  if (ui.date in ui.open) return ui.open[ui.date];
  const fin = finishedOf(w);
  return list.find(([n, t]) => !fin.includes(n) && sets.filter(s => s.exercise === n).length < t)?.[0] ?? '';
}
function exerciseCard(exercise, target, done, open, finished) {
  const a = `data-ex="${esc(exercise)}"`;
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
    <div class="muted">5–10 reps per set · <button class="link" data-act="showProg" ${a}>See progress</button></div>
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
// ---------- home: greeting and today's overview ----------
// Western Easter Sunday for a year (the "anonymous Gregorian" method).
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = (h + l - 7 * m + 114) % 31 + 1;
  return iso(new Date(y, month - 1, day));
}
function holiday(date) {
  const md = date.slice(5), e = easter(Number(date.slice(0, 4)));
  if (md === '12-24') return 'happy Christmas Eve';
  if (md === '12-25') return 'merry Christmas';
  if (md === '12-31') return 'happy New Year\'s Eve';
  if (md === '01-01') return 'happy New Year';
  if (date === e || date === daysAgo(e, -1)) return 'happy Easter';
  if (date === daysAgo(e, 1) || date === daysAgo(e, 2)) return 'happy Easter weekend';
  return '';
}
// A first name guessed from the sign-in email ("anna.smith@…" → "Anna"). Empty when not signed in.
function nameFromEmail(email) {
  const word = String(email || '').split('@')[0].split(/[^a-zA-ZÀ-ɏ]/)[0];
  return word.length >= 2 ? word[0].toUpperCase() + word.slice(1).toLowerCase() : '';
}
function firstName() {
  if (session) return nameFromEmail(session.user.email);
  if (client) return ''; // signed out
  try { return localStorage.getItem(KEY + '.name') || ''; } catch (e) { return ''; } // offline, sync library not loaded
}
function greetingFor(d, name) {
  const h = d.getHours(), part = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const hol = holiday(iso(d));
  return part + (name ? `, ${name}` : '') + (hol ? `${name ? ',' : ''} and ${hol}` : '');
}
// The same message all day; a new one tomorrow.
function pickFor(date, list, salt = 0) {
  let h = salt;
  for (const c of date) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}
const MSG = {
  rest: ['Rest day. Muscles grow while you recover.', 'Enjoy your rest day. Your body will thank you.',
    'No training today. Eat well, sleep well, come back stronger.', 'Recovery is part of the plan, not a break from it.',
    'Rest day. A walk is fine; the weights can wait.', 'Today the work happens in the kitchen and in bed: eat and sleep.'],
  ready: ['Ready to start your day?', 'No pain, no gain. Good form first, though.', 'Training day. Let\'s make it count.',
    'Warm up, lift well, go home stronger.', 'One more good session in the bank.', 'Small jumps in weight add up. Let\'s go.'],
  progress: ['You\'ve started. Let\'s finish it.', 'Keep going, you\'re on your way.', 'Back for more? Pick up where you left off.'],
  // Shown after a completed workout; a new one each time you open the app (see nextQuote).
  quote: ['Consistency beats intensity.', 'Strength is built one session at a time.',
    'The best workout is the one you showed up for.', 'Progress is quiet. Keep showing up.',
    'Today\'s effort is next month\'s strength.', 'Small steps, every week, add up to big change.',
    'You don\'t have to be extreme, just consistent.', 'Show up, do the work, go home. Repeat.',
    'A little heavier, a little stronger, every week.', 'Rest, eat, train. That\'s the whole secret.',
    'You never regret a workout you finished.', 'Good form today, heavier weights tomorrow.',
    'Discipline carries you when motivation runs out.', 'Slow progress is still progress.',
    'Strong is earned, one rep at a time.', 'Showing up is half the work.',
    'Your future self is grateful for today.', 'The weight gets lighter when you get stronger.',
    'Hard sessions build strong habits.', 'Every set counts, even the boring ones.'],
  holidayRest: { '12-25': 'Merry Christmas. Enjoy the day; the gym will still be there tomorrow.',
    '01-01': 'Happy New Year. A fresh start, and rest counts too.' },
};
function nextWorkout(today) {
  for (let i = 1; i <= 7; i++) {
    const d = daysAgo(today, -i), w = workoutOn(d);
    if (exerciseList(w).length) return `${esc(tpls()[w.template]?.name || 'Workout')} ${i === 1 ? 'tomorrow' : `on ${DAYS[weekday(d)]}`}`;
  }
  return '';
}
// New heaviest set for an exercise today, compared with every earlier day.
function newBests(sets, date) {
  return [...new Set(sets.map(s => s.exercise))].map(ex => {
    const top = Math.max(...sets.filter(s => s.exercise === ex).map(s => s.weight));
    const before = sessionsOf(ex).filter(s => s.date < date);
    return before.length && top > 0 && top > Math.max(...before.map(s => s.top)) ? `${esc(ex)} ${top} kg` : '';
  }).filter(Boolean);
}
// This week, Monday to Sunday: what each day is, and how many planned workouts are done.
function weekInfo(today) {
  const monday = daysAgo(today, weekday(today));
  const days = DAYS.map((name, i) => {
    const date = daysAgo(monday, -i);
    return { date, letter: name[0], status: statusOf(date) }; // done / planned / missed / '' (rest)
  });
  return { days, done: days.filter(d => d.status === 'done').length, planned: days.filter(d => d.status).length };
}
const ICON = {
  moon: '<svg class="icon rest" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  check: '<svg class="icon ok" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};
// A ring that fills as the week's workouts get done, with today's state in the middle.
function ring(fraction, inner, label) {
  const C = 2 * Math.PI * 62, f = Math.max(0, Math.min(1, fraction));
  return `<div class="ring" role="img" aria-label="${esc(label)}">
    <svg viewBox="0 0 150 150" aria-hidden="true"><circle class="track" cx="75" cy="75" r="62"/>
      ${f > 0 ? `<circle class="fill" cx="75" cy="75" r="62" stroke-dasharray="${(C * f).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 75 75)"/>` : ''}</svg>
    <div class="inner">${inner}</div></div>`;
}
function weekDots(days, today) {
  return `<div class="week">${days.map(d => `<button class="day ${d.status || 'rest'} ${d.date === today ? 'today' : ''}" data-act="dayCal" data-date="${d.date}" aria-label="${nice(d.date)}: ${d.status === 'done' ? 'trained' : d.status ? d.status : 'rest day'}"><span>${d.letter}</span><i></i></button>`).join('')}</div>`;
}
function homeCard(w, list, sets) {
  const today = ui.date, name = esc(tpls()[w.template]?.name || 'Workout');
  const wk = weekInfo(today), total = list.reduce((n, x) => n + x[1], 0);
  const summary = wk.planned ? (wk.done >= wk.planned ? `${wk.done} of ${wk.planned} this week. Week complete` : `${wk.done} of ${wk.planned} workout${wk.planned === 1 ? '' : 's'} this week`) : 'No workouts planned this week';
  const frame = (inner, msg, extra) => `<section class="home">
    ${ring(wk.planned ? wk.done / wk.planned : 0, inner, summary)}
    <p class="sub">${summary}</p>
    ${weekDots(wk.days, today)}
    <p class="msg">${msg}</p>${extra}</section>`;
  if (w.completed) {
    const best = newBests(sets, today);
    return frame(ICON.check, `<span class="quote">${MSG.quote[quoteIndex]}</span>`,
      `${best.length ? `<p class="hint">New best: ${best.join(', ')}</p>` : ''}
      <div class="row"><button class="wide center" data-act="begin">View workout</button></div>`);
  }
  if (!list.length) {
    const next = nextWorkout(today), weighed = db.weights[today] && !db.weights[today].deleted;
    const picker = ui.pickWorkout ? `<div class="label">Choose a workout</div>
      ${Object.entries(tpls()).map(([k, t]) => `<div class="row"><button class="wide" data-act="startTpl" data-key="${esc(k)}"><b>${esc(t.name)}</b><span class="muted"> · ${t.list.length} exercises</span></button></div>`).join('')}
      <div class="row"><button class="wide center" data-act="pickCancel">Cancel</button></div>`
      : '<div class="row"><button class="wide center" data-act="workoutInstead">Workout instead?</button></div>';
    return frame(ICON.moon, `${MSG.holidayRest[today.slice(5)] || pickFor(today, MSG.rest)}${next ? ` Next: ${next}.` : ''}`,
      picker + (weighed ? '' : '<p class="muted">Good day for a weigh-in. <button class="link" data-act="goWeigh">Log bodyweight</button></p>'));
  }
  if (sets.length) {
    return frame(`<b>${name}</b><small>${sets.length} of ${total} sets</small>`, pickFor(today, MSG.progress),
      '<div class="row"><button class="primary wide center" data-act="begin">Continue workout</button></div>');
  }
  const last = live('workouts').filter(x => x.template && x.template === w.template && x.date < today && setsOf(x.id).length).map(x => x.date).sort().pop();
  return frame(`<b>${name}</b><small>${list.length} exercises</small>`, `${pickFor(today, MSG.ready)}${last ? `<br><span class="muted">Last time: ${short(last)}</span>` : ''}`,
    '<div class="row"><button class="primary wide center" data-act="begin">Begin workout</button></div>');
}
function todayScreen() {
  const w = workoutOn(ui.date);
  const sets = w.id ? setsOf(w.id) : [];
  const list = exerciseList(w);
  const isToday = ui.date === iso(new Date());
  const top = `<h1>${isToday ? esc(greetingFor(new Date(), firstName())) : 'Workout'}</h1><div class="muted">${nice(ui.date)}</div>`;
  if (isToday && !ui.started[ui.date])
    return `<div class="hello"><h1>${esc(greetingFor(new Date(), firstName()))}</h1><div class="muted">${nice(ui.date)}</div></div>` + homeCard(w, list, sets);
  const open = openExercise(w, list, sets), fin = finishedOf(w);
  ui.open[ui.date] = open; // keep it open until you tap Done or another card
  return `${top}
    ${isToday ? '<div class="row"><button data-act="home">‹ Overview</button></div>' : '<div class="row"><button data-act="goToday">Back to today</button></div>'}
    <div class="row"><select data-change="template" aria-label="Workout for this day">${options(w.template)}</select></div>
    ${list.length ? '' : '<p>Rest day. Choose a workout above if you want to train.</p>'}
    <div id="exlist">${list.map(([name, n]) => exerciseCard(name, n, sets.filter(s => s.exercise === name), name === open, fin.includes(name))).join('')}</div>
    <div class="row"><select data-change="addExercise" aria-label="Add an exercise">${addOptions(list.map(x => x[0]))}</select></div>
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
      <div>${esc(tpls()[w.template]?.name || (exerciseList(w).length ? 'Workout' : 'Rest day'))}${has ? ` · ${setsOf(w.id).length} sets logged` : ''}</div>
      ${w.note ? `<div class="muted">${esc(w.note)}</div>` : ''}
      <div class="row"><button class="primary" data-act="open">Open workout</button></div>
      ${!has && exerciseList(w).length ? `<div class="label">Move this session to</div>
        <div class="row"><input type="date" id="moveTo" aria-label="New date"><button data-act="move">Move</button></div>` : ''}
    </section>
    <div class="row"><button data-act="calToday">Today</button></div>`;
}

// A small line chart: dates along the bottom, values up the side.
function lineChart(points, unit, label) {
  if (points.length < 2) return '<p class="muted">The chart appears after two entries.</p>';
  const W = 320, H = 150, L = 40, R = 10, T = 10, B = 24;
  const xs = points.map(p => fromIso(p.d).getTime()), vs = points.map(p => p.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1;
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
  const X = t => L + (t - x0) / (x1 - x0 || 1) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const fmt = d => fromIso(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const pts = points.map((p, i) => `${X(xs[i]).toFixed(1)},${Y(p.v).toFixed(1)}`);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}: from ${vs[0]} to ${vs[vs.length - 1]} ${unit}">
    <line x1="${L}" x2="${W - R}" y1="${Y(hi)}" y2="${Y(hi)}"/><line x1="${L}" x2="${W - R}" y1="${Y(lo)}" y2="${Y(lo)}"/>
    <text x="${L - 4}" y="${Y(hi) + 4}" text-anchor="end">${+hi.toFixed(1)}</text>
    <text x="${L - 4}" y="${Y(lo) + 4}" text-anchor="end">${+lo.toFixed(1)}</text>
    <text x="${L}" y="${H - 6}">${fmt(points[0].d)}</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end">${fmt(points[points.length - 1].d)}</text>
    <polyline points="${pts.join(' ')}"/>
    ${pts.map(p => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="3"/>`).join('')}
  </svg>`;
}
function weightTrend(entries, today) {
  const avg = a => a.reduce((s, r) => s + r.kg, 0) / a.length;
  const thisWeek = entries.filter(r => r.id > daysAgo(today, 7) && r.id <= today);
  const lastWeek = entries.filter(r => r.id > daysAgo(today, 14) && r.id <= daysAgo(today, 7));
  if (!thisWeek.length || !lastWeek.length) return entries.length ? '<p class="muted">Weigh in across two weeks to see your weekly trend.</p>' : '';
  const diff = avg(thisWeek) - avg(lastWeek);
  const advice = diff < 0.25 ? 'Below target. If this holds for 2 weeks, eat about 200 kcal more per day.'
    : diff <= 0.5 ? 'On track.' : 'Faster than needed, so some may be fat. Consider about 200 kcal less per day.';
  return `<p><b>${diff >= 0 ? '+' : ''}${diff.toFixed(2)} kg per week</b> (this week ${avg(thisWeek).toFixed(1)} kg, last week ${avg(lastWeek).toFixed(1)} kg)</p>
    <p class="muted">${advice} A common target for gaining muscle is about 0.25–0.5 kg per week.</p>`;
}
function progressScreen() {
  const today = iso(new Date());
  const entries = live('weights').sort((a, b) => a.id.localeCompare(b.id));
  const latest = entries[entries.length - 1];
  ui.wdate ||= today;
  ui.wkg ??= db.weights[ui.wdate] && !db.weights[ui.wdate].deleted ? db.weights[ui.wdate].kg : latest?.kg ?? 70;
  const existing = db.weights[ui.wdate] && !db.weights[ui.wdate].deleted;

  const logged = [...new Set(live('sets').map(s => s.exercise))].sort((a, b) => a.localeCompare(b));
  if (!logged.includes(ui.progEx)) {
    const recent = live('sets').map(s => ({ s, d: db.workouts[s.workout_id]?.date || '' })).sort((a, b) => b.d.localeCompare(a.d))[0];
    ui.progEx = recent?.s.exercise ?? null;
  }
  const sessions = ui.progEx ? sessionsOf(ui.progEx) : [];
  const best = sessions.reduce((b, s) => !b || s.top > b.top || (s.top === b.top && s.reps > b.reps) ? s : b, null);

  return `<h1>Progress</h1>
    <section class="card"><h2>Bodyweight</h2>
      <div class="muted">Weigh in 2–3 times a week, in the morning before eating.</div>
      <div class="row"><input type="date" data-change="wdate" value="${ui.wdate}" max="${today}" aria-label="Weigh-in date"></div>
      <div class="row"><div><div class="label">kg</div><div class="step">
        <button data-act="wStep" data-dir="-1" aria-label="Less weight">−</button>
        <input type="number" inputmode="decimal" step="0.1" data-change="wkg" value="${ui.wkg}" aria-label="Bodyweight in kg">
        <button data-act="wStep" data-dir="1" aria-label="More weight">+</button></div></div>
        <button class="primary" data-act="wSave" style="align-self:end">${existing ? 'Update weight' : 'Save weight'}</button></div>
      ${weightTrend(entries, today)}
      ${lineChart(entries.filter(r => r.id > daysAgo(today, 90)).map(r => ({ d: r.id, v: r.kg })), 'kg', 'Bodyweight')}
      ${entries.slice(-6).reverse().map(r => `<div class="logged"><span>${short(r.id)}: <b>${r.kg} kg</b></span>
        <span><button data-act="wDel" data-id="${esc(r.id)}" aria-label="Delete weigh-in on ${short(r.id)}">✕</button></span></div>`).join('')}
    </section>
    <section class="card"><h2>Exercise progress</h2>
      ${!logged.length ? '<p class="muted">Log some sets to see your progress here.</p>' : `
        <div class="row"><select data-change="progEx" aria-label="Exercise">${logged.map(n => `<option value="${esc(n)}" ${n === ui.progEx ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
        ${best ? `<p>Best: <b>${best.top} kg × ${best.reps}</b> on ${short(best.date)}</p>` : ''}
        ${lineChart(sessions.slice(-20).map(s => ({ d: s.date, v: s.top })), 'kg', `${ui.progEx}, heaviest set`)}
        <div class="muted">Heaviest set per session.</div>
        ${sessions.slice(-8).reverse().map(s => `<div class="logged"><span>${short(s.date)}</span>
          <span class="muted">${s.sets.map(x => `${x.weight}×${x.reps}`).join(', ')}</span></div>`).join('')}`}
    </section>`;
}

function templateEditor(key) {
  const t = tpls()[key];
  return `<div class="editor">
    <div class="row"><input data-change="tplName" value="${esc(t.name)}" maxlength="40" aria-label="Workout name"></div>
    <div id="tpllist">${t.list.map(([n, sets]) => `<div class="card closed" data-ex="${esc(n)}"><div class="head">
      <span class="tname"><b>${esc(n)}</b></span>
      <button data-act="tplSets" data-dir="-1" data-ex="${esc(n)}" aria-label="Fewer sets of ${esc(n)}">−</button>
      <span class="count">${sets} set${sets === 1 ? '' : 's'}</span>
      <button data-act="tplSets" data-dir="1" data-ex="${esc(n)}" aria-label="More sets of ${esc(n)}">+</button>
      <button data-act="tplDrop" data-ex="${esc(n)}" aria-label="Remove ${esc(n)}">✕</button>
      <span class="grip" title="Press and drag to reorder" aria-hidden="true">≡</span></div></div>`).join('')}</div>
    ${t.list.length ? '' : '<p class="muted">No exercises yet. Add one below.</p>'}
    <div class="row"><select data-change="tplAdd" aria-label="Add an exercise to this workout">${addOptions(t.list.map(x => x[0]))}</select></div>
    <div class="row"><button class="primary" data-act="editTpl" data-key="${esc(key)}">Done editing</button>
      <button class="danger" data-act="tplDelete">Delete workout</button></div>
  </div>`;
}
function settingsScreen() {
  const c = config(), signedIn = !!session, all = tpls();
  return `<h1>Settings</h1>
    <section class="card"><h2>Weekly schedule</h2>
      ${DAYS.map((d, i) => `<div class="row"><span>${d}</span><select data-change="schedule" data-day="${i}" aria-label="${d}">${options(db.plan.days[i])}</select></div>`).join('')}
    </section>
    <section class="card"><h2>Workouts</h2>
      <div class="muted">Change the exercises, order and target sets of each workout. Days you already trained keep their sets.</div>
      ${Object.entries(all).map(([k, t]) => ui.editTpl === k ? templateEditor(k)
        : `<div class="row"><button class="wide" data-act="editTpl" data-key="${esc(k)}"><b>${esc(t.name)}</b><span class="muted"> · ${t.list.length} exercises · Edit</span></button></div>`).join('')}
      <div class="row"><button data-act="tplNew">+ New workout</button><button data-act="tplReset">Reset to defaults</button></div>
    </section>
    <section class="card"><h2>Sync between devices</h2>
      <div class="muted">Sign in once on each device to keep your log in sync. The connection below is built in; change it only if you move to another Supabase project.</div>
      <div class="row"><input id="url" placeholder="Supabase project URL" value="${esc(c.url)}" aria-label="Supabase project URL"></div>
      <div class="row"><input id="key" placeholder="Publishable (anon) key" value="${esc(c.key)}" aria-label="Publishable key"></div>
      <div class="row"><button data-act="connect">Save connection</button></div>
      ${!client ? '' : signedIn ? `<p>Signed in as ${esc(session.user.email)}</p><div class="row"><button class="primary" data-act="sync">Sync now</button><button data-act="signOut">Sign out</button></div>`
        : `<div class="row"><input id="email" type="email" autocomplete="username" placeholder="Email" aria-label="Email"></div>
           <div class="row"><input id="password" type="password" autocomplete="current-password" placeholder="Password" aria-label="Password"></div>
           <div class="row"><button class="primary" data-act="signIn">Sign in</button></div>`}
      <p class="muted" role="status">${esc(ui.message)}</p>
    </section>
    <section class="card"><h2>Backup</h2>
      <div class="muted">A backup file holds everything: workouts, sets, weigh-ins and your plan. Restoring keeps any newer changes on this device.</div>
      <div class="row"><button data-act="backup">Download backup</button>
        <label class="filebtn">Restore backup<input type="file" accept=".json,application/json" data-change="restore" hidden></label></div>
      <div class="row"><button data-act="export">Export CSV (spreadsheet)</button></div>
    </section>`;
}
function render() {
  if (drag) return; // redrawn when the drag ends
  view.innerHTML = (saveFailed ? '<p style="color:var(--warn)">This browser is not saving your data. Download a backup.</p>' : '') +
    ({ today: todayScreen, calendar: calendarScreen, progress: progressScreen, settings: settingsScreen })[ui.tab]();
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

// ---------- workout templates ----------
function editTemplates(fn) {
  if (ui.editTpl && !tpls()[ui.editTpl]) { ui.editTpl = null; return; } // removed by a sync meanwhile
  const t = JSON.parse(JSON.stringify(tpls()));
  fn(t);
  db.plan.templates = t; markPlan();
}
function setTplOrder(names) {
  editTemplates(t => { const l = t[ui.editTpl].list; t[ui.editTpl].list = names.map(n => l.find(x => x[0] === n)).filter(Boolean); });
}

// ---------- backup ----------
const BOOL = v => v === true || v === false;
const STAMP = v => Number.isFinite(v) && v >= 0;
const NAMES = v => v === null || v === undefined || (Array.isArray(v) && v.every(n => typeof n === 'string' && n.length <= 60));
const VALID = {
  workouts: r => typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 64 && isDate(r.date)
    && typeof r.template === 'string' && r.template.length <= 40
    && typeof r.note === 'string' && NAMES(r.exercises) && NAMES(r.finished)
    && (r.completed == null || STAMP(r.completed)) && BOOL(r.deleted) && STAMP(r.updated_at),
  sets: r => typeof r.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.id) && typeof r.workout_id === 'string'
    && typeof r.exercise === 'string' && r.exercise.length > 0 && r.exercise.length <= 60
    && Number.isInteger(r.set_no) && r.set_no > 0 && Number.isFinite(r.weight) && r.weight >= 0 && r.weight <= 999
    && Number.isInteger(r.reps) && r.reps > 0 && r.reps <= 100 && Number.isInteger(r.rir) && r.rir >= 0 && r.rir <= 10
    && BOOL(r.deleted) && STAMP(r.updated_at),
  weights: r => isDate(r.id) && Number.isFinite(r.kg) && r.kg >= 20 && r.kg <= 400 && BOOL(r.deleted) && STAMP(r.updated_at),
};
const validPlan = p => p && Array.isArray(p.days) && p.days.length === 7 && p.days.every(d => typeof d === 'string')
  && isDate(p.start) && STAMP(p.updated_at)
  && (p.templates == null || (typeof p.templates === 'object' && Object.values(p.templates).every(t => t && typeof t.name === 'string'
    && Array.isArray(t.list) && t.list.every(x => Array.isArray(x) && typeof x[0] === 'string' && Number.isInteger(x[1]) && x[1] >= 1 && x[1] <= 10))));
async function restoreFrom(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { return alert('That file is not a backup from this app.'); }
  if (data?.app !== 'training-tracker' || !Array.isArray(data.workouts) || !Array.isArray(data.sets)) return alert('That file is not a backup from this app.');
  const weights = Array.isArray(data.weights) ? data.weights : [];
  if (!confirm(`Restore the backup from ${String(data.exported || '').slice(0, 10) || 'an unknown date'}? It has ${data.workouts.length} workout days, ${data.sets.length} sets and ${weights.length} weigh-ins. Newer changes on this device are kept.`)) return;
  // Wait for a running sync, so restored rows are compared with the newest server data before they are sent.
  clearTimeout(syncTimer);
  while (syncing) await wait(100);
  let count = 0, skipped = 0;
  for (const [table, rows] of [['workouts', data.workouts], ['weights', weights], ['sets', data.sets]]) {
    for (const r of rows) {
      const row = r && { ...pick(r, FIELDS[table]) };
      if (!row || !VALID[table](row) || (table === 'sets' && !db.workouts[row.workout_id])) { skipped++; continue; }
      const local = db[table][row.id];
      if (!local || row.updated_at > local.updated_at) { db[table][row.id] = { ...row, dirty: true }; count++; }
    }
  }
  if (validPlan(data.plan) && data.plan.updated_at > db.plan.updated_at) {
    db.plan = { ...pick(data.plan, ['days', 'start', 'templates', 'updated_at']), dirty: true }; count++;
  }
  save(); queueSync();
  ui.message = `Restored ${count} item${count === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} damaged one${skipped === 1 ? '' : 's'}` : ''}.`;
  ui.tab = 'settings';
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- actions ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (field, v) => {
  v = Number.isFinite(v) ? Math.max(0, v) : 0;
  if (field === 'weight') return Math.min(999, Math.round(v * 100) / 100);
  return Math.min(field === 'rir' ? 10 : 100, Math.round(v));
};
const clampKg = v => Number.isFinite(v) ? Math.min(400, Math.max(20, Math.round(v * 10) / 10)) : 70;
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
    // Freeze the day's exercise list once training starts, so later workout edits do not change this day.
    if (!Array.isArray(w.exercises)) { w.exercises = exerciseList(w).map(x => x[0]); put('workouts', w); }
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
    const row = ensureWorkout(ui.date);
    row.finished = finishedOf(row).filter(n => n !== ex);
    saveOrder(exerciseList(row).map(x => x[0]).filter(n => n !== ex));
  },
  // Deletes the day's sets and makes it a rest day, so the weekly schedule does not refill it.
  clearDay() {
    const w = workoutOn(ui.date), done = w.id ? setsOf(w.id) : [];
    if (!confirm(`Delete this workout${done.length ? ` and its ${done.length} logged set(s)` : ''}? The day becomes a rest day.`)) return;
    for (const s of done) { s.deleted = true; put('sets', s); }
    const row = ensureWorkout(ui.date);
    Object.assign(row, { template: '', exercises: null, finished: null, completed: null, note: '' }); put('workouts', row);
    for (const k of Object.keys(ui.drafts)) if (k.startsWith(ui.date + '|')) delete ui.drafts[k];
    delete ui.open[ui.date]; delete ui.started[ui.date];
  },
  // Today's overview card
  begin() { ui.started[ui.date] = true; scrollTo(0, 0); },
  home() { delete ui.started[ui.date]; ui.pickWorkout = false; scrollTo(0, 0); },
  workoutInstead() { ui.pickWorkout = true; },
  pickCancel() { ui.pickWorkout = false; },
  startTpl(el) {
    if (!tpls()[el.dataset.key]) return;
    setTemplate(ui.date, el.dataset.key); delete ui.open[ui.date];
    ui.pickWorkout = false; ui.started[ui.date] = true; scrollTo(0, 0);
  },
  dayCal(el) { ui.date = el.dataset.date; ui.month = ui.date.slice(0, 7); ui.tab = 'calendar'; scrollTo(0, 0); },
  goWeigh() { ui.tab = 'progress'; ui.wdate = iso(new Date()); ui.wkg = null; scrollTo(0, 0); },
  // Tap a folded card to open it (the open one folds); tap the open one to fold it.
  openEx(el) {
    const ex = el.dataset.ex, w = workoutOn(ui.date);
    const now = openExercise(w, exerciseList(w), w.id ? setsOf(w.id) : []);
    ui.open[ui.date] = now === ex ? '' : ex;
    if (now !== ex) ui.scrollTo = ex;
  },
  // Finish this exercise (its sets are already saved), fold it and open the next unfinished one.
  finishEx(el) {
    const ex = el.dataset.ex, w = ensureWorkout(ui.date), fin = [...finishedOf(w)];
    if (!fin.includes(ex)) fin.push(ex);
    w.finished = fin; put('workouts', w);
    delete ui.editing[`${ui.date}|${ex}`];
    const names = exerciseList(w).map(x => x[0]), i = names.indexOf(ex);
    const next = [...names.slice(i + 1), ...names.slice(0, i)].find(n => !fin.includes(n));
    ui.open[ui.date] = next || '';
    ui.scrollTo = next || '__complete';
  },
  showProg(el) { ui.progEx = el.dataset.ex; ui.tab = 'progress'; scrollTo(0, 0); },
  // Sets are already saved as they are logged. This wraps up: sync now, celebrate, go to the calendar.
  async complete() {
    const w = workoutOn(ui.date), done = w.id ? setsOf(w.id) : [];
    if (!done.length) return alert('Log at least one set first.');
    actions.stopTimer();
    const row = ensureWorkout(ui.date);
    row.completed = Date.now(); put('workouts', row);
    delete ui.started[ui.date]; // Today shows the "completed" screen next time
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
    if (exerciseList(target).length && !confirm(`Replace ${tpls()[target.template]?.name || 'the workout'} on ${nice(to)}?`)) return;
    const src = workoutOn(from), order = Array.isArray(src.exercises) ? [...src.exercises] : null;
    setTemplate(to, src.template);
    if (order) { const t = workoutOn(to); t.exercises = order; put('workouts', t); }
    setTemplate(from, '');
    ui.date = to; ui.month = to.slice(0, 7);
  },
  // Bodyweight
  wStep(el) { ui.wkg = clampKg(Number(ui.wkg) + Number(el.dataset.dir) * 0.1); },
  wSave() {
    const date = ui.wdate || iso(new Date());
    if (date > iso(new Date())) return alert('Choose today or an earlier day.');
    put('weights', { id: date, kg: clampKg(Number(ui.wkg)), deleted: false });
  },
  wDel(el) {
    const r = db.weights[el.dataset.id];
    if (!r || !confirm(`Delete the weigh-in on ${short(r.id)}?`)) return;
    r.deleted = true; put('weights', r);
    if (ui.wdate === r.id) ui.wkg = null;
  },
  // Workouts in Settings
  editTpl(el) { ui.editTpl = ui.editTpl === el.dataset.key ? null : el.dataset.key; },
  tplNew() {
    const name = (prompt('Name of the new workout (e.g. Push day)') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!name) return;
    const key = 'w' + Date.now().toString(36);
    editTemplates(t => { t[key] = { name, list: [] }; });
    ui.editTpl = key;
  },
  tplSets(el) {
    editTemplates(t => {
      const item = t[ui.editTpl].list.find(x => x[0] === el.dataset.ex);
      if (item) item[1] = Math.min(10, Math.max(1, item[1] + Number(el.dataset.dir)));
    });
  },
  tplDrop(el) { editTemplates(t => { t[ui.editTpl].list = t[ui.editTpl].list.filter(x => x[0] !== el.dataset.ex); }); },
  tplDelete() {
    const key = ui.editTpl, name = tpls()[key]?.name;
    if (!confirm(`Delete the workout "${name}"? Days in your weekly schedule that use it become rest days. Sets you already logged are kept.`)) return;
    editTemplates(t => { delete t[key]; });
    db.plan.days = db.plan.days.map(d => d === key ? '' : d); markPlan();
    ui.editTpl = null;
  },
  tplReset() {
    if (!confirm('Reset all workouts to the app\'s defaults? Your own workouts are removed, and schedule days that used them become rest days.')) return;
    db.plan.templates = null;
    db.plan.days = db.plan.days.map(d => PLANS[d] ? d : '');
    markPlan(); ui.editTpl = null;
  },
  // Backup
  backup() {
    const strip = rows => Object.values(rows).map(({ dirty, ...r }) => r);
    download(`training-backup-${iso(new Date())}.json`, JSON.stringify({
      app: 'training-tracker', version: 2, exported: new Date().toISOString(),
      workouts: strip(db.workouts), sets: strip(db.sets), weights: strip(db.weights),
      plan: pick(db.plan, ['days', 'start', 'templates', 'updated_at']),
    }), 'application/json');
  },
  export() {
    const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [['date', 'workout', 'exercise', 'set', 'weight_kg', 'reps', 'reps_in_reserve', 'note']];
    for (const w of live('workouts').sort((a, b) => a.date.localeCompare(b.date)))
      for (const s of setsOf(w.id)) rows.push([w.date, tpls()[w.template]?.name || '', s.exercise, s.set_no, s.weight, s.reps, s.rir, w.note]);
    download(`training-${iso(new Date())}.csv`, rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv');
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
  template(el) { setTemplate(ui.date, el.value); delete ui.open[ui.date]; },
  addExercise(el) {
    let name = el.value;
    if (!name) return;
    const names = exerciseList(workoutOn(ui.date)).map(x => x[0]);
    if (name === '__new' && !(name = askNewExercise())) return;
    if (names.includes(name)) return alert(`${name} is already in this workout.`);
    saveOrder([...names, name]);
    ui.open[ui.date] = name; ui.scrollTo = name;
  },
  note(el) { const w = ensureWorkout(ui.date); w.note = el.value; put('workouts', w); },
  schedule(el) { db.plan.days[Number(el.dataset.day)] = el.value; markPlan(); },
  progEx(el) { ui.progEx = el.value; },
  wdate(el) {
    ui.wdate = isDate(el.value) ? el.value : iso(new Date());
    const r = db.weights[ui.wdate];
    if (r && !r.deleted) ui.wkg = r.kg;
  },
  wkg(el) { const v = parseFloat(el.value); if (Number.isFinite(v)) ui.wkg = clampKg(v); el.value = ui.wkg; },
  tplName(el) { editTemplates(t => { t[ui.editTpl].name = el.value.trim().slice(0, 40) || 'Workout'; }); },
  tplAdd(el) {
    let name = el.value;
    if (!name) return;
    if (name === '__new' && !(name = askNewExercise())) return;
    if (tpls()[ui.editTpl].list.some(x => x[0] === name)) return alert(`${name} is already in this workout.`);
    editTemplates(t => { t[ui.editTpl].list.push([name, 2]); });
  },
  async restore(el) { const f = el.files[0]; el.value = ''; if (f) { await restoreFrom(f); render(); } },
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
    if (!['stopTimer', 'export', 'backup'].includes(el.dataset.act)) render();
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.field) { // typed number: update the draft without redrawing, so the next tap is not lost
    const d = ui.drafts[`${ui.date}|${el.dataset.ex}`], f = el.dataset.field;
    d[f] = clamp(f, parseFloat(el.value)); el.value = d[f];
  } else if (changes[el.dataset.change]) {
    changes[el.dataset.change](el);
    if (!['note', 'wkg', 'restore', 'tplName'].includes(el.dataset.change)) render();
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
  const names = orderOf(drag.list), changed = names.join('|') !== drag.before, inEditor = drag.list.id === 'tpllist';
  drag = null;
  if (changed) inEditor ? setTplOrder(names) : saveOrder(names);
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
// Built-in connection, so every device only needs a sign-in. The publishable key is meant to be public:
// row level security lets each signed-in user reach only their own rows. Settings can override it.
const DEFAULT_SYNC = { url: 'https://qsarlseywibrxokzhhea.supabase.co', key: 'sb_publishable_nqgHZa2xOm5coEp61yCj7g_dALxSubx' };
function config() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY + '.config'));
    if (c?.url && c?.key) return c;
  } catch (e) { }
  return { ...DEFAULT_SYNC };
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
      // Remember the name for the greeting, for when the app opens offline without the sync library.
      try { const n = s ? nameFromEmail(s.user.email) : ''; n ? localStorage.setItem(KEY + '.name', n) : localStorage.removeItem(KEY + '.name'); } catch (e) { }
      if (changed) {
        const typing = ['INPUT', 'SELECT'].includes(document.activeElement?.tagName);
        if (ui.tab === 'settings' || (ui.tab === 'today' && !typing)) render();
        queueSync();
      }
    });
  } catch (e) { client = null; ui.message = e.message; }
}
function queueSync() { clearTimeout(syncTimer); syncTimer = setTimeout(sync, 1500); }
const TABLES = ['workouts', 'sets', 'weights']; // workouts before sets: sets refer to them
const FIELDS = {
  workouts: ['id', 'date', 'template', 'note', 'exercises', 'finished', 'completed', 'deleted', 'updated_at'],
  sets: ['id', 'workout_id', 'exercise', 'set_no', 'weight', 'reps', 'rir', 'deleted', 'updated_at'],
  weights: ['id', 'kg', 'deleted', 'updated_at'],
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
    for (const table of TABLES) {
      for (const remote of await pullAll(table)) {
        const local = db[table][remote.id];
        if (!local || remote.updated_at > local.updated_at) {
          const row = { ...pick(remote, FIELDS[table]), dirty: false };
          if (table === 'sets') row.weight = Number(row.weight);
          if (table === 'weights') row.kg = Number(row.kg);
          if (table === 'workouts') row.completed = row.completed == null ? null : Number(row.completed);
          db[table][remote.id] = row;
          redraw = true;
        }
      }
    }
    const plan = check(await client.from('plans').select('*').maybeSingle());
    if (plan && (plan.updated_at > db.plan.updated_at || (plan.updated_at === db.plan.updated_at && plan.start !== db.plan.start))) {
      db.plan = { days: plan.days, start: plan.start, templates: plan.templates ?? null, updated_at: plan.updated_at, dirty: false }; redraw = true;
    }
    db.owner = user;
    for (const table of TABLES) {
      const dirty = Object.values(db[table]).filter(r => r.dirty).map(r => pick(r, FIELDS[table]));
      for (let i = 0; i < dirty.length; i += 500) {
        const batch = dirty.slice(i, i + 500);
        check(await client.from(table).upsert(batch.map(r => ({ ...r, user_id: user }))));
        for (const sent of batch) if (db[table][sent.id].updated_at === sent.updated_at) db[table][sent.id].dirty = false;
      }
    }
    if (db.plan.dirty || !plan) {
      const sent = db.plan.updated_at;
      check(await client.from('plans').upsert({ user_id: user, ...pick(db.plan, ['days', 'start', 'updated_at']), templates: db.plan.templates ?? null }));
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
addEventListener('storage', e => { if (e.key === KEY && e.newValue) { db = JSON.parse(e.newValue); db.weights ||= {}; render(); } });
// If the app stays open past midnight, move on to the new day.
let shownToday = iso(new Date()), shownGreeting = greetingFor(new Date(), '');
function rollDay() {
  const now = iso(new Date()), greeting = greetingFor(new Date(), '');
  if (greeting !== shownGreeting) { // e.g. morning turned to afternoon
    shownGreeting = greeting;
    const typing = ['INPUT', 'SELECT'].includes(document.activeElement?.tagName);
    if (now === shownToday && ui.tab === 'today' && !typing) render();
  }
  if (now === shownToday) return;
  if (ui.date === shownToday) { ui.date = now; ui.month = now.slice(0, 7); }
  if (ui.wdate === shownToday) ui.wdate = now;
  shownToday = now; render();
}
setInterval(rollDay, 30000);
// The quote moves on each time you open the app, and when you come back after 30 minutes away.
let quoteIndex = 0, hiddenAt = 0;
function nextQuote() {
  let i = -1;
  try { i = parseInt(localStorage.getItem(KEY + '.quote'), 10); } catch (e) { }
  quoteIndex = Number.isInteger(i) && i >= 0 ? (i + 1) % MSG.quote.length : 0;
  try { localStorage.setItem(KEY + '.quote', String(quoteIndex)); } catch (e) { }
}
nextQuote();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 30 * 60 * 1000) { hiddenAt = 0; nextQuote(); render(); }
  rollDay(); queueSync(); if (timerEnd > Date.now()) tick();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.warn);
save();
connectClient();
render();
