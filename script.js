'use strict';

// Only use a publishable key (or legacy anon key), NEVER a secret/service_role key.
const SUPABASE_URL = 'https://pjaimhzeazwxunbnjump.supabase.co';
const SUPABASE_KEY = 'sb_publishable_it9NBKXoBafFFk1MHL2gaQ_opMl69Ij';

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

function weightFromField(source, value) {
  if (value === null || !Number.isFinite(value)) return null;
  return source === 'total' ? value : Math.round((Number(source) + 2 * value) * 100) / 100;
}
function sideFromTotal(total, bar) {
  return total === null || total < bar ? null : Math.round((total - bar) * 500) / 1000;
}

// Reference arithmetic for the reduced template only; not a maximum-lift test.
function referenceTotal(pb, percentage) {
  if (!Number.isFinite(pb) || pb <= 0 || !Number.isFinite(percentage) || percentage < 0 || percentage > 99999.99) return null;
  return Math.round((pb * percentage + Number.EPSILON)) / 100;
}

function initDatabase() {
  const $ = id => document.getElementById(id);
  const panels = ['db-profiles','db-exercises','db-program'];
  let client, profile, exercise, busy = false, referenceDirty = false;
  let data = {profiles: [], exercises: [], rows: []};
  const editors = new Map(), dirty = new Set();
  const status = (message, error = false) => {
    $('db-status').textContent = message;
    $('db-status').className = error ? 'error' : 'hint';
  };
  const panel = id => panels.forEach(x => { $(x).hidden = x !== id; });
  const unwrap = result => { if (result.error) throw result.error; return result.data; };
  const el = (tag, text, cls) => {
    const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n;
  };
  const action = (label, handler, cls = 'secondary') => {
    const b = el('button',label,cls); b.type='button'; b.addEventListener('click',()=>run(handler)); return b;
  };
  async function run(task) {
    if (busy) return;
    busy = true; $('database-view').inert = true; $('database-view').setAttribute('aria-busy','true'); status('');
    try { await task(); } catch (e) { status(e.message || String(e),true); }
    finally { busy=false; $('database-view').inert=false; $('database-view').removeAttribute('aria-busy'); }
  }
  async function connect() {
    if (SUPABASE_URL.includes('YOUR-PROJECT') || SUPABASE_KEY.includes('YOUR-PUBLISHABLE')) throw new Error('Set SUPABASE_URL and SUPABASE_KEY in script.js first.');
    if (!window.supabase) throw new Error('Supabase library did not load.');
    if (!client) client=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
    const {session}=unwrap(await client.auth.getSession());
    if (!session) unwrap(await client.auth.signInAnonymously());
  }
  // Paginate to avoid Supabase's usual 1,000-row response limit.
  async function all(table, columns) {
    const result=[]; let last=null;
    for (;;) {
      let q=client.from(table).select(columns).order('id').limit(200);
      if(last!==null) q=q.gt('id',last);
      const page=unwrap(await q); if(!page.length) return result;
      result.push(...page); last=page[page.length-1].id;
    }
  }
  async function loadAll() {
    const [profiles,exercises,rows]=await Promise.all([
      all('training_profiles','id,owner_id,name,created_at'),
      all('training_exercises','id,owner_id,profile_id,name,reference_1rm,created_at'),
      all('training_rows','*')
    ]);
    data={profiles:profiles.sort((a,b)=>a.created_at.localeCompare(b.created_at)),exercises:exercises.sort((a,b)=>a.created_at.localeCompare(b.created_at)),rows:rows.sort((a,b)=>a.section-b.section||a.week-b.week||a.position-b.position)};
  }
  const exercisesFor=id=>data.exercises.filter(x=>x.profile_id===id);
  const rowsFor=id=>data.rows.filter(x=>x.exercise_id===id);
  const completion=ex=>{const r=rowsFor(ex.id);return `${r.filter(x=>x.completed).length}/${r.length} rows done`;};
  function clearEditors(){dirty.clear();editors.clear();referenceDirty=false;}
  async function loadProfiles(){
    await loadAll(); clearEditors(); const list=$('profile-list');list.replaceChildren();
    if(!data.profiles.length)list.append(el('p','No users yet.'));
    for(const p of data.profiles){
      const item=el('div',undefined,'db-item'), buttons=el('div',undefined,'db-actions');
      buttons.append(action('Open',async()=>{profile=p;await loadExercises();}),action('Delete user',async()=>{
        if(!window.confirm(`Permanently delete ${p.name} and every exercise and row?`))return;
        unwrap(await client.from('training_profiles').delete().eq('id',p.id).select('id').single()); await loadProfiles();status('User deleted.');
      },'danger'));
      item.append(el('strong',p.name),buttons);
      const summary=el('div',undefined,'profile-exercises');
      const moves=exercisesFor(p.id);
      if(!moves.length)summary.append(el('p','No exercises yet.'));
      for(const ex of moves){
        const line=el('p',`${ex.name} · ${completion(ex)}`);line.append(' ',action('Open',async()=>{profile=p;exercise=ex;await loadProgram();}));summary.append(line);
      }
      item.append(summary);list.append(item);
    }
    panel('db-profiles');
  }
  async function loadExercises(){
    await loadAll();clearEditors();
    profile=data.profiles.find(p=>p.id===profile.id);if(!profile){await loadProfiles();return;}
    $('profile-title').textContent=profile.name+' — Exercises';const list=$('exercise-list');list.replaceChildren();
    const moves=exercisesFor(profile.id);if(!moves.length)list.append(el('p','No exercises yet.'));
    for(const ex of moves){
      const item=el('div',undefined,'db-item'),buttons=el('div',undefined,'db-actions');
      buttons.append(action('Open',async()=>{exercise=ex;await loadProgram();}),action('Delete',async()=>{
        if(!window.confirm(`Delete ${ex.name} and all rows?`))return;
        unwrap(await client.from('training_exercises').delete().eq('id',ex.id).select('id').single());await loadExercises();status('Exercise deleted.');
      },'danger'));
      item.append(el('span',`${ex.name} · ${completion(ex)}`),buttons);list.append(item);
    }
    panel('db-exercises');
  }
  const fields=[['sets','Sets','1'],['reps','Reps','1'],['percentage','Planned / recorded %','0.01'],['total_kg','Recorded total kg','0.01']];
  function buildRow(record){
    const tr=el('tr');tr.append(el('td',`Week ${record.week}${record.position>1?' · '+record.position:''}`));
    const inputs={},sides={},state=el('span','Saved','save-state');
    const check=el('input');check.type='checkbox';check.checked=record.completed===true;check.setAttribute('aria-label',`Done week ${record.week}, row ${record.position}`);
    const td=el('td');td.append(check);tr.append(td);
    function mark(){dirty.add(record.id);state.textContent='Unsaved';$('save-all').textContent='Save All *';}
    function numeric(label,step,max,value){const input=el('input');input.type='number';input.min='0';input.step=step;input.max=max;input.value=value??'';input.setAttribute('aria-label',label+' week '+record.week);const cell=el('td');cell.append(input);tr.append(cell);return input;}
    for(const [key,label,step] of fields){inputs[key]=numeric(label,step,step==='1'?'2147483647':key==='percentage'?'99999.99':'99999999.99',record[key]);if(key==='sets'||key==='reps')inputs[key].addEventListener('input',mark);}
    for(const bar of [20,15])sides[bar]=numeric(`Per side ${bar} kg`,'0.005',String((99999999.99-bar)/2),record['per_side_'+bar]);
    const refState=el('small',undefined,'reference-state');inputs.total_kg.parentElement.append(refState);
    const actual=el('td','—');tr.append(actual);
    function updateActual(){const pb=$('reference-1rm').valueAsNumber,total=inputs.total_kg.valueAsNumber;actual.textContent=check.checked&&Number.isFinite(pb)&&pb>0&&Number.isFinite(total)&&total>=0?format(total/pb*100)+'%':'—';}
    function sync(source){const input=source==='total'?inputs.total_kg:sides[source];if(!input.validity.valid){mark();return;}const total=weightFromField(source,input.value===''?null:input.valueAsNumber);if(source!=='total')inputs.total_kg.value=total??'';for(const bar of [20,15])if(source!==bar)sides[bar].value=sideFromTotal(total,bar)??'';mark();updateActual();}
    function referenceIssue(){
      const pb=$('reference-1rm');
      if(check.checked)return 'Done — preserved';
      if(pb.value==='' || !pb.validity.valid || !(pb.valueAsNumber>0))return 'Enter a valid PB';
      const percent=inputs.percentage;
      if(percent.value==='')return 'Missing percentage';
      if(!percent.validity.valid || !Number.isFinite(percent.valueAsNumber))return 'Invalid percentage';
      // if(percent.valueAsNumber<0 || percent.valueAsNumber>75)return 'Outside auto range (0–75%)';
      return '';
    }
    function describeReference(){
      const issue=referenceIssue();
      if(issue){refState.textContent=issue;return;}
      const expected=referenceTotal($('reference-1rm').valueAsNumber,inputs.percentage.valueAsNumber);
      refState.textContent=inputs.total_kg.valueAsNumber===expected?' ':inputs.total_kg.value===''?'Ready to calculate':'Manual / saved total';
    }
    function updateReference(onlyEmpty=false){
      const issue=referenceIssue();
      if(issue || (onlyEmpty && inputs.total_kg.value!=='')){describeReference();return false;}
      const total=referenceTotal($('reference-1rm').valueAsNumber,inputs.percentage.valueAsNumber);
      if(total===null){describeReference();return false;}
      if(inputs.total_kg.valueAsNumber!==total){inputs.total_kg.value=String(total);sync('total');}
      describeReference();return true;
    }
    inputs.percentage.addEventListener('input',()=>{mark();updateReference();});
    inputs.total_kg.addEventListener('input',()=>{sync('total');describeReference();});for(const bar of [20,15])sides[bar].addEventListener('input',()=>{sync(bar);describeReference();});
    const applyDone=()=>{tr.classList.toggle('completed',check.checked);updateActual();describeReference();};check.addEventListener('change',()=>{applyDone();mark();});applyDone();
    const notes=el('textarea');notes.maxLength=4000;notes.value=record.notes??'';notes.setAttribute('aria-label','Notes week '+record.week);notes.addEventListener('input',mark);const notesTd=el('td');notesTd.append(notes);tr.append(notesTd);
    const controls=el('td');controls.append(action('Delete',async()=>{if(!window.confirm('Delete this row?'))return;if(!(await saveAll()))return;unwrap(await client.from('training_rows').delete().eq('id',record.id).select('id').single());await loadProgram();status('Row deleted.');},'danger'),state);tr.append(controls);
    editors.set(record.id,{updateActual,updateReference,read(){for(const input of [...Object.values(inputs),...Object.values(sides)])if(!input.validity.valid){input.reportValidity();throw new Error(`Invalid number in week ${record.week}.`);}const values={id:record.id,completed:check.checked,notes:notes.value};for(const [key] of fields)values[key]=inputs[key].value===''?null:inputs[key].valueAsNumber;return values;},saved(){state.textContent='Saved';}});updateReference(true);return tr;
  }
  async function loadProgram(){
    await loadAll();clearEditors();exercise=data.exercises.find(x=>x.id===exercise.id);if(!exercise){await loadExercises();return;}
    $('exercise-title').textContent=exercise.name;$('reference-1rm').value=exercise.reference_1rm??'';$('save-all').textContent='Save All';
    const rows=rowsFor(exercise.id),container=$('program-tables');container.replaceChildren();
    for(const section of [1,2]){
      container.append(el('h3','Section '+section));const wrap=el('div',undefined,'table-wrap'),table=el('table',undefined,'log-table'),head=el('thead'),headers=el('tr');
      for(const title of ['Week','Done','Sets','Reps','Planned / recorded %','Total kg','Per side 20 kg','Per side 15 kg','Actual % of PB (done)','Notes','Actions']){const th=el('th',title);th.scope='col';headers.append(th);}head.append(headers);const body=el('tbody');for(const r of rows.filter(r=>Number(r.section)===section))body.append(buildRow(r));table.append(head,body);wrap.append(table);container.append(wrap);
      const bar=el('div',undefined,'db-actions'),week=el('input');week.type='number';week.min='1';week.max='999';week.step='1';week.required=true;week.value='1';week.setAttribute('aria-label','Week for new row in section '+section);
      bar.append(week,action('Add row',async()=>{if(!week.reportValidity()||!(await saveAll()))return;const w=week.valueAsNumber;const existing=unwrap(await client.from('training_rows').select('position').eq('exercise_id',exercise.id).eq('section',section).eq('week',w).order('position',{ascending:false}).limit(1));unwrap(await client.from('training_rows').insert({owner_id:exercise.owner_id,exercise_id:exercise.id,section,week:w,position:(existing[0]?.position??0)+1}));await loadProgram();status('Row added.');}));container.append(bar);
    }
    panel('db-program');
  }
  async function saveAll(){
    if(!dirty.size&&!referenceDirty){status('All changes saved.');return true;}
    const pb=$('reference-1rm');if(!pb.reportValidity())return false;
    const changes=[...dirty].map(id=>editors.get(id).read());status('Saving all changes…');
    unwrap(await client.rpc('training_save_program',{p_exercise:exercise.id,p_reference:pb.value===''?null:pb.valueAsNumber,p_reference_changed:referenceDirty,p_rows:changes}));
    for(const id of dirty)editors.get(id).saved();dirty.clear();referenceDirty=false;$('save-all').textContent='Save All';status('All changes saved.');return true;
  }
  async function openDatabase(){
    $('home-view').hidden=true;$('database-view').hidden=false;panel(null);status('Loading users and exercise logs…');await connect();await loadProfiles();status('Connected.');
    if(location.hash!=='#database')history.replaceState(null,'','#database');
  }
  $('open-database').addEventListener('click',()=>run(openDatabase));
  $('db-home').addEventListener('click',()=>run(async()=>{if(!(await saveAll()))return;$('database-view').hidden=true;$('home-view').hidden=false;history.replaceState(null,'',location.pathname+location.search);}));
  $('db-users-back').addEventListener('click',()=>run(loadProfiles));
  $('db-exercises-back').addEventListener('click',()=>run(async()=>{if(await saveAll())await loadExercises();}));
  $('profile-form').addEventListener('submit',e=>{e.preventDefault();run(async()=>{const name=$('profile-name').value.trim();if(!name)throw new Error('Enter a name.');unwrap(await client.from('training_profiles').insert({name}));$('profile-form').reset();await loadProfiles();status('User added.');});});
  $('exercise-form').addEventListener('submit',e=>{e.preventDefault();run(async()=>{const name=$('exercise-name').value.trim();if(!name)throw new Error('Enter an exercise name.');unwrap(await client.rpc('training_create_exercise',{p_profile:profile.id,p_name:name,p_default:$('exercise-template').value==='default'}));$('exercise-form').reset();await loadExercises();status('Exercise added.');});});
  $('reference-1rm').addEventListener('input',()=>{referenceDirty=true;$('save-all').textContent='Save All *';for(const ed of editors.values()){ed.updateReference();ed.updateActual();}});
  $('recalculate-reference').addEventListener('click',()=>run(async()=>{
    const pb=$('reference-1rm');
    if(!pb.reportValidity() || !(pb.valueAsNumber>0)){status('Enter a positive PB first.',true);return;}
    if(!window.confirm('Recalculate unfinished eligible rows in both sections? Manual totals in those rows may be replaced. Completed rows are preserved.'))return;
    let eligible=0;
    for(const ed of editors.values()){if(ed.updateReference())eligible++;ed.updateActual();}
    status(`${eligible} of ${editors.size} rows eligible. ${editors.size-eligible} skipped; see each row for the reason. Use Save All to store changes.`);
  }));
  $('reference-form').addEventListener('submit',e=>{e.preventDefault();run(saveAll);});
  $('restore-default').addEventListener('click',()=>run(async()=>{
    if(!exercise || !(await saveAll()))return;
    if(!window.confirm('Fill missing and completely empty rows with the reduced default template? Existing records will be preserved.'))return;
    const added=unwrap(await client.rpc('training_restore_default_rows',{p_exercise:exercise.id}));
    await loadProgram();status(`${added} empty or missing rows populated. Existing records preserved.`);
  }));
  $('workspace-form').addEventListener('submit',e=>{e.preventDefault();run(async()=>{unwrap(await client.rpc('training_join_workspace',{p_code:$('workspace-code').value}));$('workspace-code').value='';await loadProfiles();status('Shared workspace connected.');});});
  window.addEventListener('beforeunload',e=>{if(dirty.size||referenceDirty){e.preventDefault();e.returnValue='';}});
  if(location.hash==='#database')void run(openDatabase);
}
if(typeof document!=='undefined')initDatabase();


