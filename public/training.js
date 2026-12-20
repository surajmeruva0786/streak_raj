import { dateKey, localInput } from './model.js';

const presets = {
  Gym: ['Bench press', 'Squat', 'Deadlift', 'Overhead press', 'Barbell row', 'Incline dumbbell press'],
  Calisthenics: ['Pull-ups', 'Push-ups', 'Dips', 'Handstand', 'L-sit', 'Front lever'],
  MMA: ['Bag work', 'Pad work', 'Sparring', 'Wrestling', 'BJJ', 'Shadowboxing'],
  Run: ['Easy run', 'Intervals', 'Long run'],
  'Quick set': ['Push-ups', 'Squats'],
};

export function setsOf(entry) {
  if (!entry || entry.mode === 'Run') return [];
  if (Array.isArray(entry.series)) return entry.series;
  const { weight = 0, reps = 0, hold = 0 } = entry;
  return Array.from({ length: Math.min(entry.sets, 500) }, () => ({ weight, reps, hold }));
}

export function readSeries(values, mode) {
  const mma = mode === 'MMA';
  const columns = mma ? ['seconds','effort'] : ['weight','reps','hold'];
  const inputs = columns.map(key => values.getAll(key));
  if (!inputs[0].length || inputs.some(list => list.length !== inputs[0].length)) throw Error('Add a set or round.');
  return inputs[0].map((_, i) => {
    const row = Object.fromEntries(columns.map((key,j) => [key,Number(inputs[j][i])]));
    if (Object.values(row).some(n => !Number.isFinite(n) || n < 0 || n > 100000) ||
        !columns.every(k => k === 'weight' || Number.isInteger(row[k]))) throw Error('Check row ' + (i+1) + '.');
    if (mma && (!row.seconds || row.effort > 10)) throw Error('Enter round seconds and optional effort from 1 to 10.');
    if (!mma && !row.reps && !row.hold) throw Error('Enter reps or hold seconds for set ' + (i+1) + '.');
    return row;
  });
}

export function describe(row) {
  if (row.seconds) return row.seconds + 's' + (row.effort ? ' @ ' + row.effort + '/10' : '');
  return [row.weight && row.weight + ' kg', row.reps && row.reps + ' reps', row.hold && row.hold + 's hold'].filter(Boolean).join(' × ');
}

export function progress(entries) {
  const groups = new Map();
  for (const e of entries.filter(e => e.kind === 'training' && e.mode !== 'Run').sort((a,b) => b.at-a.at)) {
    const name = e.title.trim().toLowerCase().replace(/\s+/g,' ');
    const key = e.mode + '/' + name;
    if (!groups.has(key)) groups.set(key, { latest:e, days:new Map(), load:0, reps:0, hold:0, seconds:0, rounds:0, volume:0 });
    const group = groups.get(key);
    const day = dateKey(e.at);
    if (!group.days.has(day)) group.days.set(day, []);
    for (const row of setsOf(e)) {
      group.days.get(day).push(describe(row));
      if (e.mode === 'MMA') {
        group.seconds += row.seconds;
        group.rounds++;
      } else {
        group.volume += row.weight * row.reps;
        group.load = Math.max(group.load, row.weight);
        group.reps = Math.max(group.reps, row.reps);
        group.hold = Math.max(group.hold, row.hold);
      }
    }
    if (e.note) group.days.get(day).push(e.note);
  }
  return [...groups.values()];
}

export function progressView(entries, escape) {
  return progress(entries).map(({ latest, days, load, reps, hold, seconds, rounds, volume }) => {
    const stats = latest.mode === 'MMA' ? [rounds + ' rounds', +(seconds/60).toFixed(1) + ' min total']
      : [load && 'Peak ' + load + ' kg', reps && 'Max ' + reps + ' reps', hold && 'Best ' + hold + 's', volume && +volume.toFixed(2) + ' kg volume'];
    return '<details class="exercise"><summary><strong>' + escape(latest.title) + '</strong> · ' + escape(latest.mode)
      + '<small>' + stats.filter(Boolean).join(' · ') + '</small></summary>'
      + [...days].map(([day, lines]) => '<p><b>' + day + '</b><br>' + escape(lines.join(' · ')) + '</p>').join('')
      + '<button type="button" class="button" data-action="repeat:' + escape(latest.id) + '">Repeat last log</button></details>';
  }).join('') || '<p class="empty">Log an exercise to compare sets and rounds by day.</p>';
}

export function workoutForm(item, timestamp, repeat, { editor, openForm, field, numeric, select, escape, save, removeItem, titles }) {
  const mode = item?.mode || 'Gym';
  const body = select('Training type','mode',Object.keys(presets),mode)
    + field('Exercise or drill','title',item?.title,{ required:true }).replace('<input ', '<input list="movements" autocomplete="off" ')
    + '<datalist id="movements"></datalist><div id="series"></div>'
    + field('Notes','note',repeat ? '' : item?.note,{placeholder:'Technique, assistance or next target'})
    + field('Logged at','at',localInput(timestamp),{type:'datetime-local',required:true});
  openForm(item && !repeat ? 'Edit exercise' : 'Log exercise',body,save,{ removeItem });
  const form = editor.querySelector('form');
  const container = form.querySelector('#series');
  const drafts = new Map();
  const type = m => ['Run','MMA'].includes(m) ? m : 'strength';
  function display() {
    const selected = form.elements.mode.value;
    const mma = selected === 'MMA';
    const group = type(selected);
    form.elements.title.placeholder = presets[selected][0];
    form.querySelector('datalist').innerHTML = [...new Set([...presets[selected], ...titles(selected)])]
      .map(name => '<option value="' + escape(name) + '"></option>').join('');
    if (drafts.has(group)) return container.replaceChildren(drafts.get(group));
    const block = document.createElement('div');
    drafts.set(group,block);
    container.replaceChildren(block);
    if (group === 'Run') {
      block.className = 'field-pair';
      block.innerHTML = numeric('Distance (km)','distance',item?.distance,{min:0.01}) + numeric('Minutes','minutes',item?.minutes,{min:1,step:1});
      return;
    }
    block.innerHTML = '<div class="set-line set-head"><span>#</span>' +
      (mma ? '<span>Seconds</span><span>Effort /10</span>' : '<span>Load kg</span><span>Reps</span><span>Hold s</span>') +
      '</div><div class="set-list"></div><button type="button" class="button add-set">+ Add ' + (mma ? 'round' : 'set') + '</button>';
    block.className = mma ? 'rounds' : 'strength';
    const list = block.querySelector('.set-list');
    const renumber = () => [...list.children].forEach((line,i) => {
      line.firstChild.textContent = i+1;
      line.lastChild.disabled = list.children.length === 1;
      line.lastChild.setAttribute('aria-label', 'Remove row ' + (i+1));
    });
    function append(row) {
      const line = document.createElement('div');
      line.className = 'set-line';
      const input = (key,label,min=0,step=1) => '<input aria-label="' + label + '" type="number" name="' + key +
        '" step="' + step + '" min="' + min + '" value="' + escape(row[key] || '') + '"' +
        (key === 'seconds' ? ' required' : key === 'effort' ? ' max="10"' : '') + '>';
      line.innerHTML = '<span></span>' + (mma ? input('seconds','Round seconds',1) + input('effort','Effort',1)
        : input('weight','Load in kg',0,'any') + input('reps','Reps') + input('hold','Hold seconds')) +
        '<button type="button" class="icon-button">×</button>';
      list.append(line);
      line.lastChild.onclick = () => { line.remove(); renumber(); };
    }
    const initial = item && type(item.mode) === group ? setsOf(item) : [];
    (initial.length ? initial : [mma ? {seconds:180} : {}]).forEach(append);
    renumber();
    block.querySelector('.add-set').onclick = () => {
      append(Object.fromEntries([...list.lastChild.querySelectorAll('input')].map(el => [el.name,el.value])));
      renumber();
      list.lastChild.scrollIntoView({block:'nearest'});
    };
  }
  form.elements.mode.onchange = display;
  display();
}
