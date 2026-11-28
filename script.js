'use strict';

const supabaseClient = window.supabase.createClient(
    window.ENV.SUPABASE_URL,
    window.ENV.SUPABASE_PUBLISHABLE_KEY
);

// Only use a publishable key (or legacy anon key), NEVER a secret/service_role key.
const SUPABASE_URL = window.ENV.SUPABASE_URL
const SUPABASE_KEY = window.ENV.SUPABASE_PUBLISHABLE_KEY


// Reference percentage model: approximate, not a physiological guarantee.
const REP_PERCENTAGES = Object.freeze({ 1: 100, 2: 95, 4: 90, 6: 85, 8: 80, 10: 75, 12: 70 });
const DISPLAY_REPS = [1, 2, 4, 6, 8, 10, 12];
const PERCENT_GROUPS = [
  { title: 'Group 1', percentages: [80, 82.5, 85, 87.5, 90, 92.5, 95] },
  { title: 'Group 2', percentages: [60, 65, 67.5, 70, 72, 75, 77.5, 80] }
];

const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });
const format = value => formatter.format(value);

function percentageForReps(reps) {
  if (!Number.isInteger(reps) || reps < 1 || reps > 12) throw new RangeError('Repetitions must be an integer from 1 to 12.');
  if (Object.hasOwn(REP_PERCENTAGES, reps)) return REP_PERCENTAGES[reps];
  // Interpolate odd repetition counts between adjacent reference points.
  return (REP_PERCENTAGES[reps - 1] + REP_PERCENTAGES[reps + 1]) / 2;
}

function calculateRepMax(weight, reps) {
  if (!Number.isFinite(weight) || weight <= 0) throw new RangeError('Enter a positive weight.');
  const max = weight / (percentageForReps(reps) / 100);
  if (!Number.isFinite(max)) throw new RangeError('Weight is too large.');
  return {
    max,
    rows: DISPLAY_REPS.map(repetitions => ({
      repetitions,
      percentage: REP_PERCENTAGES[repetitions],
      weight: max * (REP_PERCENTAGES[repetitions] / 100)
    }))
  };
}

function calculatePercentage(totalWeight, barWeight, percentage) {
  if (![15, 20].includes(barWeight)) throw new RangeError('Select a 15 or 20 kg barbell.');
  if (!Number.isFinite(totalWeight) || totalWeight < barWeight) throw new RangeError('Total weight must be at least the barbell weight.');
  const target = totalWeight * (percentage / 100);
  const difference = target - barWeight;
  // Tolerance avoids incorrectly rejecting a target equal to the bar due to floating-point noise.
  const available = difference >= -1e-9;
  return { percentage, target, platesTotal: available ? Math.max(0, difference) : null, perSide: available ? Math.max(0, difference) / 2 : null };
}

function init() {
  const byId = id => document.getElementById(id);
  const home = byId('home-view');
  const calculator = byId('calculator-view');
  byId('open-calculator').addEventListener('click', () => {
    home.hidden = true;
    calculator.hidden = false;
    byId('back-home').focus();
  });
  byId('back-home').addEventListener('click', () => {
    calculator.hidden = true;
    home.hidden = false;
    byId('open-calculator').focus();
  });

  function row(values, heading = false) {
    const tr = document.createElement('tr');
    for (const value of values) {
      const cell = document.createElement(heading ? 'th' : 'td');
      if (heading) cell.scope = 'col';
      cell.textContent = value;
      tr.append(cell);
    }
    return tr;
  }

  function showError(id, message = '') {
    const element = byId(id);
    element.textContent = message;
    element.hidden = !message;
  }

  // Hide old output after inputs change, so it cannot be confused with new input values.
  for (const [form, results, error] of [
    ['rep-form', 'rep-results', 'rep-error'],
    ['percent-form', 'percent-results', 'percent-error']
  ]) {
    byId(form).addEventListener('input', () => {
      byId(results).hidden = true;
      showError(error);
    });
  }

  byId('rep-form').addEventListener('submit', event => {
    event.preventDefault();
    showError('rep-error');
    try {
      const result = calculateRepMax(byId('rep-weight').valueAsNumber, byId('rep-count').valueAsNumber);
      byId('rep-summary').textContent = `Estimated 1RM: ${format(result.max)} kg`;
      byId('rep-rows').replaceChildren(...result.rows.map(item => row([
        item.repetitions, `${format(item.percentage)}%`, format(item.weight)
      ])));
      byId('rep-results').hidden = false;
    } catch (error) {
      byId('rep-results').hidden = true;
      showError('rep-error', error.message);
    }
  });

  byId('percent-form').addEventListener('submit', event => {
    event.preventDefault();
    showError('percent-error');
    try {
      const bar = Number(byId('bar-weight').value);
      const total = byId('total-weight').valueAsNumber;
      const groups = PERCENT_GROUPS.map(group => ({
        title: group.title,
        rows: group.percentages.map(p => calculatePercentage(total, bar, p))
      }));
      byId('percent-summary').textContent = `Reference: ${format(total)} kg · Barbell: ${format(bar)} kg`;
      const container = byId('percent-groups');
      container.replaceChildren();
      for (const group of groups) {
        const heading = document.createElement('h3');
        heading.textContent = group.title;
        const wrapper = document.createElement('div');
        wrapper.className = 'table-wrap';
        const table = document.createElement('table');
        table.setAttribute('aria-label', group.title);
        const head = document.createElement('thead');
        head.append(row(['Percentage', 'Total (kg)', 'Excl. bar (kg)', 'Per side (kg)'], true));
        const body = document.createElement('tbody');
        for (const item of group.rows) {
          body.append(row([
            `${format(item.percentage)}%`, format(item.target),
            item.platesTotal === null ? '—' : format(item.platesTotal),
            item.perSide === null ? 'Below bar weight' : format(item.perSide)
          ]));
        }
        table.append(head, body);
        wrapper.append(table);
        container.append(heading, wrapper);
      }
      byId('percent-results').hidden = false;
    } catch (error) {
      byId('percent-results').hidden = true;
      showError('percent-error', error.message);
    }
  });
}

if (typeof document !== 'undefined') init();

// ========================================
// SECTION 3: SUPABASE DATABASE
// ========================================

function initDatabase() {
  const $ = id => document.getElementById(id);
  const dbPanels = ['db-profiles', 'db-exercises', 'db-program'];
  let client, profile, exercise;
  let busy = false;
  let dirty = new Set();
  const status = (message, error = false) => {
    $('db-status').textContent = message;
    $('db-status').className = error ? 'error' : 'hint';
  };
  const panel = id => dbPanels.forEach(x => { $(x).hidden = x !== id; });
  const unwrap = result => { if (result.error) throw result.error; return result.data; };
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const action = (label, handler, cls = 'secondary') => {
    const b = el('button', label, cls);
    b.type = 'button';
    b.addEventListener('click', () => run(handler));
    return b;
  };
  async function run(task) {
    if (busy) return;
    busy = true;
    $('database-view').setAttribute('aria-busy', 'true');
    status('');
    try { await task(); }
    catch (error) { status(error.message || String(error), true); }
    finally { busy = false; $('database-view').removeAttribute('aria-busy'); }
  }
  function mayLeave() {
    return dirty.size === 0 || window.confirm('Discard unsaved row changes?');
  }
  async function connect() {
    if (SUPABASE_URL.includes('YOUR-PROJECT') || SUPABASE_KEY.includes('YOUR-PUBLISHABLE')) {
      throw new Error('Set SUPABASE_URL and SUPABASE_KEY in script.js first.');
    }
    if (!window.supabase) throw new Error('Supabase library did not load. Check your connection.');
    if (!client) client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    const { session } = unwrap(await client.auth.getSession());
    if (!session) unwrap(await client.auth.signInAnonymously());
  }
  async function loadProfiles() {
    const profiles = unwrap(await client.from('training_profiles').select('id,name').order('created_at'));
    const list = $('profile-list');
    list.replaceChildren();
    if (!profiles.length) list.append(el('p', 'No users yet.'));
    for (const p of profiles) {
      const item = el('div', undefined, 'db-item');
      item.append(el('span', p.name), action('Open', async () => { profile = p; await loadExercises(); }));
      list.append(item);
    }
    dirty.clear(); panel('db-profiles');
  }
  async function loadExercises() {
    const exercises = unwrap(await client.from('training_exercises').select('id,name').eq('profile_id', profile.id).order('created_at'));
    $('profile-title').textContent = profile.name + ' — Exercises';
    const list = $('exercise-list'); list.replaceChildren();
    if (!exercises.length) list.append(el('p', 'No exercises yet.'));
    for (const ex of exercises) {
      const item = el('div', undefined, 'db-item');
      const buttons = el('div', undefined, 'db-actions');
      buttons.append(action('Open', async () => { exercise = ex; await loadProgram(); }),
        action('Delete', async () => {
          if (!window.confirm(`Delete ${ex.name} and all its rows?`)) return;
          unwrap(await client.from('training_exercises').delete().eq('id', ex.id).select('id').single());
          await loadExercises(); status('Exercise deleted.');
        }, 'danger'));
      item.append(el('span', ex.name), buttons); list.append(item);
    }
    dirty.clear(); panel('db-exercises');
  }
  const rowFields = [
    ['sets', 'Sets', '1'], ['reps', 'Reps', '1'],
    ['percentage', '% of 1RM (recorded)', '0.01'], ['total_kg', 'Total kg (recorded)', '0.01']
  ];
  function buildRow(record) {
    const tr = el('tr'); tr.append(el('td', `Week ${record.week}${record.position > 1 ? ' · ' + record.position : ''}`));
    const inputs = {};
    function markDirty() { dirty.add(record.id); save.textContent = 'Save*'; }
    for (const [key, label, step] of rowFields) {
      const input = el('input'); input.type = 'number'; input.min = '0'; input.step = step;
      input.max = step === '1' ? '2147483647' : key === 'percentage' ? '99999.99' : '99999999.99';
      input.value = record[key] ?? ''; input.setAttribute('aria-label', label + ' week ' + record.week);
      inputs[key] = input; input.addEventListener('input', markDirty);
      const td = el('td'); td.append(input); tr.append(td);
    }
    const side20 = el('td'), side15 = el('td');
    const preview = () => {
      const total = inputs.total_kg.valueAsNumber;
      side20.textContent = Number.isFinite(total) && total >= 20 ? format((total - 20) / 2) : '—';
      side15.textContent = Number.isFinite(total) && total >= 15 ? format((total - 15) / 2) : '—';
    };
    inputs.total_kg.addEventListener('input', preview); preview(); tr.append(side20, side15);
    const notes = el('textarea'); notes.maxLength = 4000; notes.value = record.notes ?? '';
    notes.setAttribute('aria-label', 'Notes week ' + record.week); notes.addEventListener('input', markDirty);
    const notesTd = el('td'); notesTd.append(notes); tr.append(notesTd);
    const controls = el('td');
    const save = action('Save', async () => {
      const update = { notes: notes.value };
      for (const [key] of rowFields) {
        const input = inputs[key];
        if (!input.reportValidity()) return;
        update[key] = input.value === '' ? null : input.valueAsNumber;
      }
      // Disable this row while saving to avoid losing edits made during the request.
      const fields = [...Object.values(inputs), notes]; fields.forEach(x => x.disabled = true);
      try {
        unwrap(await client.from('training_rows').update(update).eq('id', record.id).select('id').single());
        dirty.delete(record.id); save.textContent = 'Save'; status('Row saved.');
      } finally { fields.forEach(x => x.disabled = false); }
    });
    const del = action('Delete', async () => {
      if (!window.confirm('Delete this row?')) return;
      unwrap(await client.from('training_rows').delete().eq('id', record.id).select('id').single());
      dirty.delete(record.id); tr.remove(); status('Row deleted.');
    }, 'danger');
    controls.append(save, ' ', del); tr.append(controls); return tr;
  }
  async function loadProgram() {
    const rows = unwrap(await client.from('training_rows').select('*').eq('exercise_id', exercise.id).order('section').order('week').order('position').limit(10000));
    $('exercise-title').textContent = exercise.name;
    const container = $('program-tables'); container.replaceChildren();
    for (const section of [1, 2]) {
      container.append(el('h3', 'Section ' + section));
      const wrap = el('div', undefined, 'table-wrap');
      const table = el('table', undefined, 'log-table');
      const head = el('thead'); const headers = el('tr');
      for (const title of ['Week', 'Sets', 'Reps', '% of 1RM', 'Total kg', 'Per side 20 kg', 'Per side 15 kg', 'Notes', 'Actions']) {
        const th = el('th', title); th.scope = 'col'; headers.append(th);
      }
      head.append(headers); const body = el('tbody');
      for (const r of rows.filter(r => r.section === section)) body.append(buildRow(r));
      table.append(head, body); wrap.append(table); container.append(wrap);
      const bar = el('div', undefined, 'db-actions');
      const week = el('input'); week.type = 'number'; week.min = '1'; week.max = '999'; week.step = '1'; week.required = true;
      week.value = '1'; week.setAttribute('aria-label', 'Week for new row in section ' + section);
      bar.append(week, action('Add row', async () => {
        if (!week.reportValidity() || !mayLeave()) return;
        const w = week.valueAsNumber;
        const existing = unwrap(await client.from('training_rows').select('position').eq('exercise_id', exercise.id).eq('section', section).eq('week', w).order('position', {ascending:false}).limit(1));
        unwrap(await client.from('training_rows').insert({ exercise_id: exercise.id, section, week: w, position: (existing[0]?.position ?? 0) + 1 }));
        await loadProgram(); status('Row added.');
      })); container.append(bar);
    }
    dirty.clear(); panel('db-program');
  }
  $('open-database').addEventListener('click', () => run(async () => {
    $('home-view').hidden = true; $('database-view').hidden = false; panel(null);
    status('Connecting…'); await connect(); await loadProfiles(); status('Connected.');
  }));
  $('db-home').addEventListener('click', () => run(async () => {
    if (!mayLeave()) return; dirty.clear(); $('database-view').hidden = true; $('home-view').hidden = false;
  }));
  $('db-users-back').addEventListener('click', () => run(loadProfiles));
  $('db-exercises-back').addEventListener('click', () => run(async () => { if (mayLeave()) await loadExercises(); }));
  $('profile-form').addEventListener('submit', event => { event.preventDefault(); run(async () => {
    const name = $('profile-name').value.trim(); if (!name) throw new Error('Enter a name.');
    unwrap(await client.from('training_profiles').insert({name})); $('profile-form').reset(); await loadProfiles(); status('User added.');
  }); });
  $('exercise-form').addEventListener('submit', event => { event.preventDefault(); run(async () => {
    const name = $('exercise-name').value.trim(); if (!name) throw new Error('Enter an exercise name.');
    unwrap(await client.rpc('training_create_exercise', {p_profile: profile.id, p_name: name, p_default: $('exercise-template').value === 'default'}));
    $('exercise-form').reset(); await loadExercises(); status('Exercise added.');
  }); });
  window.addEventListener('beforeunload', event => { if (dirty.size) { event.preventDefault(); event.returnValue = ''; } });
}
if (typeof document !== 'undefined') initDatabase();
