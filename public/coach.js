import { dateKey, localInput, shiftDay } from './model.js';
import { contextFor, fields, reviewedWrites, localSummary } from './coach-data.js';

const modes = {
  ask: ['Ask Streak', 'Which habit needs attention this week?'],
  log: ['Smart log', '30 push-ups, 1 L water, 8,500 total steps and 45 minutes of OS'],
  food: ['Estimate a meal', '2 chapatis, 150 g cooked dal and 2 eggs'],
  meals: ['Meal ideas', 'Suggest three options using my remaining calories and protein.'],
  brief: ['Daily briefing', 'What should I prioritise for the rest of today?'],
  insights: ['AI insights', 'Find patterns in my logs and one change worth trying.'],
  report: ['Progress report', 'Compare both periods and recommend my next three actions.'],
  study: ['Study coach', 'Plan 3 hours of OS and DBMS revision with breaks.'],
  training: ['Training review', 'How consistent have my workouts been?'],
  habits: ['Streak coach', 'Which streaks are at risk and what can I still do?'],
  goal: ['Goal breakdown', 'Create a realistic plan with milestones and tasks.'],
  tasks: ['Organise my day', 'Prioritise my open tasks and suggest a schedule.'],
};
const shortcuts = {
  today: ['brief','log'], analysis: ['insights','report','archive'], food: ['food','meals'],
  study: ['study'], training: ['training','log'], tasks: ['tasks'], habits: ['habits'], history: ['log'],
};
const preferences = {
  enabled: ['AI features', ['On','Off']], style: ['Coaching style',['Balanced','Friendly','Strict']],
  length: ['Answers',['Short','Detailed']], objective: ['Focus',['Balanced','Academics','Fitness','Productivity']],
  wake: ['Wake up','time'], sleep: ['Bedtime','time'], hours: ['Study hours available per day','number'],
  diet: ['Diet and food restrictions'], allergies: ['Allergies and intolerances'], budget: ['Budget and food access'],
  foods: ['Frequently eaten foods and portions'], personal: ['Other context for coaching'],
};
const labels = { at:'Logged at', day:'Date', due:'Deadline', deadline:'Deadline', remind:'Reminder',
  litres:'Water (L)', steps:'Replacement total', nextStep:'Next step', weight:'Weight (kg)', hold:'Hold (s)',
  calories:'Calories (kcal)', protein:'Protein (g)', distance:'Distance (km)', reps:'Reps per set' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[ch]);
const button = (key, label, primary = false) => '<button type="button" data-ai="' + key +
  '" class="button' + (primary ? ' primary' : '') + '">' + esc(label) + '</button>';
const options = (values, chosen) => values.map(v => '<option' + (v === chosen ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
function input(key, label, type, value, optional = false) {
  const attrs = ' name="' + key + '"' + (optional ? '' : ' required');
  return '<label>' + esc(label) + (Array.isArray(type)
    ? '<select' + attrs + '>' + options(type,value) + '</select>'
    : '<input' + attrs + ' type="' + type + '" value="' + esc(value) + '" maxlength="' + (key === 'personal' ? 500 : 140)
      + '"' + (type === 'number' ? ' min="0" step="any"' : '') + '>') + '</label>';
}
function preview(row, index, selected) {
  const kind = row.kind;
  if (!Object.hasOwn(fields,kind)) throw new Error('Unrecognised item. Please rephrase.');
  const values = { ...row, day: row.at?.slice(0,10) || selected, deadline: row.due?.slice(0,10),
    at: row.at || selected + localInput(Date.now()).slice(10), title: row.title || (kind === 'run' ? 'Run' : '') };
  const types = { mode:['Gym','Calisthenics','Quick set'], title:'text', subject:'text', nextStep:'text', day:'date',
    deadline:'date', at:'datetime-local', due:'datetime-local', remind:'datetime-local' };
  return '<fieldset data-kind="' + kind + '"><legend><label><input type="checkbox" checked> ' + esc(kind)
    + ' ' + (index + 1) + (kind === 'steps' ? ' · replaces this day’s steps' : kind === 'food' ? ' · estimate' : '')
    + '</label></legend><div class="field-pair">' + fields[kind].map(key => input(key, labels[key] || key[0].toUpperCase() + key.slice(1),
      types[key] || 'number', values[key] ?? (['weight','hold','reps'].includes(key) ? 0 : ''), ['subject','due','remind','nextStep'].includes(key))).join('')
    + '</div></fieldset>';
}

export function isSummary(message) {
  return /\b(summary|summari[sz]e|overview|recap)\b/i.test(message)
    && !/\b(add|create|record|log|save|schedule|remind|set|update)\b/i.test(message);
}

export function createCoach({ snapshot, active, token, notify, refresh, startStudy }) {
  const dialog = document.querySelector('#coach');
  const cache = new Map();
  let prefs = {}, warning = '', briefing, closeCurrent;
  const on = () => prefs.enabled !== 'Off';
  function strip(page, day, data) {
    if (page === 'settings') return '<section class="panel ai-strip"><div><h2>AI preferences</h2><p>' +
      esc(warning || (on() ? 'Choose your coaching style, schedule and food preferences.' : 'AI is off.')) +
      '</p></div>' + button('preferences','Edit preferences') + '</section>';
    if (!on() || !shortcuts[page] || (page === 'today' && day !== dateKey())) return '';
    const title = page === 'today' ? ['Morning','Afternoon','Evening'][period()] + ' briefing' :
      page === 'analysis' ? 'Explore your patterns' : 'Ask Streak';
    const current = page === 'today' && briefing && briefing.key === briefKey(data,day) ? briefing.answer : '';
    return '<section class="ai-strip"><div><strong>✦ ' + title + '</strong>' +
      (current ? '<p class="ai-copy">' + esc(current) + '</p>' : '') + '</div><div class="ai-actions">' +
      shortcuts[page].map(key => button(key, key === 'archive' ? 'Saved reports' : key === 'brief' ? 'Review today' : modes[key][0])).join('') + '</div></section>';
  }
  function period() { const hour = new Date().getHours(); return hour < 12 ? 0 : hour < 18 ? 1 : 2; }
  function briefKey(data, day) {
    return JSON.stringify([day,period(),data.goals,data.entries,data.habits,data.habitChecks,data.tasks,data.personalGoals]);
  }
  function open(mode, goalId) {
    if (!on() && mode !== 'preferences') return;
    const initial = snapshot();
    const goal = goalId && initial.data.personalGoals.find(g => g.id === goalId);
    const end = ['brief','goal','habits'].includes(mode) ? dateKey() : initial.day;
    const controller = new AbortController();
    const live = () => dialog.open && !controller.signal.aborted;
    let recording, busy = false, writing = false, history = [], report;
    const q = selector => dialog.querySelector(selector);
    const all = selector => [...dialog.querySelectorAll(selector)];
    let startStudyTask;
    const title = mode === 'preferences' ? 'AI preferences' : mode === 'archive' ? 'Saved reports' : modes[mode][0];
    dialog.innerHTML = '<div class="coach-body"><div class="dialog-top"><h2 id="coach-title">✦ ' + title +
      '</h2>' + button('close','Close') + '</div><div class="coach-content"></div><p role="status" class="coach-status"></p></div>';
    const content = q('.coach-content');
    const status = text => { if (live()) q('.coach-status').textContent = text; };
    function cleanup() {
      controller.abort();
      recording?.stream.getTracks().forEach(t => t.stop());
      dialog.oninput = dialog.onclick = dialog.onsubmit = dialog.oncancel = dialog.onchange = null;
    }
    closeCurrent = () => { cleanup(); dialog.close(); };
    dialog.onclose = () => { if (!dialog.open) cleanup(); };
    dialog.oncancel = event => { if (writing) event.preventDefault(); else cleanup(); };
    dialog.showModal();
    async function run(work, text, saving = false) {
      if (busy || !live()) return;
      busy = true;
      writing = saving;
      status(text);
      const controls = all('button,textarea,select,input').filter(el => !el.disabled && (saving || el.dataset.ai !== 'close'));
      controls.forEach(el => el.disabled = true);
      try {
        await work();
        status('');
      } catch (error) {
        status(error.code === 'permission-denied' ? 'Publish the updated Firestore rules to use AI settings and reports.' :
          error.message || 'Please try again.');
      } finally {
        controls.forEach(el => el.disabled = false);
        busy = writing = false;
      }
    }
    async function request(payload) {
      const bearer = await token();
      if (!live() || !on()) throw new Error('AI is off.');
      const response = await fetch('/api/ai', { method:'POST', signal:controller.signal,
        headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + bearer }, body:JSON.stringify(payload) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.answer) throw new Error(result.error || 'AI is unavailable. You can keep logging manually.');
      return result;
    }
    if (mode === 'preferences') {
      content.innerHTML = '<p>Only requests you start go to Groq. Avoid sensitive details. Preferences sync to your account.</p>' +
        '<form class="form-fields" id="ai-settings">' + Object.entries(preferences).map(([key,[label,type]]) =>
          input(key,label,type || 'text',prefs[key],true)).join('') + '<button class="button primary">Save preferences</button></form>';
    } else if (mode === 'archive') {
      run(async () => {
        const reports = await active().reports();
        if (live()) content.innerHTML = reports.map(r => '<details><summary>' + esc(r.id) +
          '</summary><p class="ai-copy">' + esc(r.answer) + '</p></details>').join('') || '<p>Save a progress report to read it here.</p>';
      }, 'Loading reports…');
    } else {
      const period = initial.range || 7;
      const hasRange = !['log','food','meals','brief'].includes(mode);
      content.innerHTML = (goal ? '<p><b>' + esc(goal.title) + '</b> · Due ' + esc(goal.deadline) + '</p>' : '') +
        '<div class="coach-thread"></div><form id="ai-ask" class="form-fields">' +
        (hasRange ? '<label>Period ending ' + esc(end) + '<select name="range">' +
          options(['7 days','30 days','Month to date'],period + ' days') + '</select></label>' : '<small>Selected date · ' + esc(end) + '</small>') +
        (mode === 'ask' ? '<div class="ai-actions ai-examples">' + button('example-summary','Summarise me') + button('example-focus','Plan today') + button('example-habit','Review streaks') + button('example-log','Log activity') + '</div>' : '') +
        '<textarea aria-label="Message to Streak" maxlength="1500" rows="3" placeholder="' + esc(modes[mode][1]) + '"></textarea>' +
        '<div class="ai-actions">' + button('voice','Record voice') + '<button class="button primary" type="submit">' +
        (['food','log'].includes(mode) ? 'Preview entries' : 'Ask Streak') + '</button></div></form>' +
        '<p class="ai-note">Groq receives your message and relevant summaries or preferences. Voice sends audio for transcription. Check suggestions before saving. Food values are estimates. Verify ingredients for allergies.</p>';
    }
    async function ask(message, range) {
      if (!message && ['ask','food','log'].includes(mode)) throw new Error('Enter a question or describe your log.');
      const state = snapshot();
      if (!state.ready && !['log','food'].includes(mode)) throw new Error('Wait for your data to finish syncing.');
      const key = mode === 'brief' ? briefKey(state.data,end) : undefined;
      const data = { ...state.data };
      // Use the live range whenever possible. Otherwise read just the missing dates.
      const start = shiftDay(end,1-2*range);
      const loadedStart = shiftDay(state.day,1-(state.range ? state.range*2 : 7));
      if (!['log','food'].includes(mode) && end === state.day && start < loadedStart) {
        const prior = await active().aiEntries(Date.parse(start+'T00:00'), Date.parse(loadedStart+'T00:00'));
        data.entries = [...prior,...data.entries];
      } else if (!['log','food'].includes(mode) && end !== state.day) {
        data.entries = await active().aiEntries(Date.parse(shiftDay(end,1-2*range)+'T00:00'),Date.parse(shiftDay(end,1)+'T00:00'));
      }
      if (!live()) return;
      const context = contextFor({ mode, data, end, range, preferences:prefs, habits:state.habits, goal });
      if (history.length) context.history = history.slice(-2).map(h => [h.question.slice(0,300),h.answer.slice(0,650)]);
      const question = message || modes[mode][1];
      const summary = mode === 'ask' && isSummary(question);
      if (summary) {
        // Keep aggregate metrics for every selected day, skip the raw chart matrix.
        delete context.daily;
        delete context.dailyColumns;
      }
      const cacheKey = JSON.stringify([mode,question,{ ...context, now:context.now.slice(0,13) }]);
      const reuse = summary || ['brief','report','insights','habits','training','meals'].includes(mode);
      let result = reuse && cache.get(cacheKey);
      if (!result) {
        try {
          result = await request({ mode:summary ? 'summary' : mode, message:question, context });
        } catch (error) {
          if (!live()) return;
          if (!summary || !on()) throw error;
          result = { answer: localSummary(context) + '\n\nAI unavailable · ' + error.message, local:true };
        }
      }
      if (!live()) return;
      if (reuse && !result.local) {
        if (cache.size >= 16) cache.delete(cache.keys().next().value);
        cache.set(cacheKey,result);
      }
      if (mode === 'brief') { briefing = { key, answer:result.answer }; refresh(); }
      if (mode === 'report') report = { id: end + ' · ' + range + ' days', answer:result.answer };
      const rows = result.drafts || [];
      const foodSummary = rows.some(r => r.kind === 'food') ? '<output class="meal-total"></output>' : '';
      const form = rows.length ? '<form id="ai-review" class="form-fields"><strong>Review before saving</strong>' +
        rows.map((r,i) => preview(r,i,end)).join('') + foodSummary + '<button class="button primary">Approve and save selected</button></form>' : '';
      history.push({ question, answer:result.answer });
      const thread = q('.coach-thread');
      thread.innerHTML = history.slice(-3).map(h => '<p class="ai-question">' + esc(h.question) +
        '</p><div class="ai-copy">' + esc(h.answer) + '</div>').join('') + form +
        (report ? button('save-report','Save report') : '') + (rows.length ? '<small>A follow-up replaces this preview.</small>' : '');
      updateMeal();
      q('textarea').value = '';
      q('textarea').placeholder = 'Ask a follow-up…';
      all('.ai-question').at(-1).scrollIntoView({ block:'nearest' });
    }
    async function voice(control) {
      if (recording) {
        if (recording.state === 'recording') recording.stop();
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {
        return status('Microphone recording is unavailable. Type your message instead.');
      }
      await run(async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
        try {
          if (!live()) { stream.getTracks().forEach(t => t.stop()); return; }
          const mimeType = ['audio/webm','audio/mp4','audio/ogg'].find(type => MediaRecorder.isTypeSupported(type));
          if (!mimeType) throw new Error('This browser cannot record supported audio.');
          const recorder = new MediaRecorder(stream,{ mimeType, audioBitsPerSecond:64000 });
          const chunks = [];
          recorder.ondataavailable = e => chunks.push(e.data);
          recorder.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            if (!live()) return;
            recording = null;
            control.textContent = 'Record voice';
            q('#ai-ask [type=submit]').disabled = false;
            run(async () => {
              const blob = new Blob(chunks,{ type:mimeType });
              if (!blob.size || blob.size > 3000000) throw new Error('Record a shorter message and try again.');
              const audio = await new Promise((resolve,reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result.split(',')[1]);
                reader.onerror = () => reject(new Error('Could not read voice note.'));
                reader.readAsDataURL(blob);
              });
              const result = await request({ mode:'voice', audio, format:mimeType.split('/')[1] });
              if (live()) {
                const box = q('textarea');
                box.value = (box.value + ' ' + result.answer).trim();
                box.focus();
              }
            },'Transcribing…');
          };
          recorder.start();
          recording = recorder;
          control.textContent = '● Stop recording (45s max)';
          setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); },45000);
        } catch (error) {
          stream.getTracks().forEach(t => t.stop());
          throw error;
        }
      },'Requesting microphone…');
      if (live() && recording) q('#ai-ask [type=submit]').disabled = true;
    }
    dialog.onclick = event => {
      const control = event.target.closest('button');
      if (!control) return;
      const key = control.dataset.ai;
      if (key === 'close' && !writing) return closeCurrent();
      if (busy || recording && key !== 'voice') return;
      if (key?.startsWith('example-')) {
        const box = q('textarea');
        box.value = { 'example-summary':'Give me a summary of my progress.', 'example-focus':modes.brief[1], 'example-habit':modes.habits[1], 'example-log':'Please log ' }[key];
        box.focus();
      }
      if (key === 'voice') voice(control);
      if (key === 'save-report') run(async () => {
        await active().saveReport(report);
        if (live()) control.replaceWith('Saved in Analysis · Saved reports');
      },'Saving report…',true);
      if (key === 'study') { closeCurrent(); startStudy(startStudyTask); }
    };
    function updateMeal() {
      const total = q('.meal-total');
      if (!total) return;
      const meals = all('fieldset[data-kind="food"]').filter(el => !el.disabled);
      const amount = key => meals.reduce((sum,el) => sum + Number(el.querySelector('[name=' + key + ']').value),0);
      total.textContent = 'Selected foods · ' + Math.round(amount('calories')) + ' kcal · ' + Number(amount('protein').toFixed(1)) + ' g protein';
    }
    dialog.oninput = updateMeal;
    dialog.onchange = event => {
      if (event.target.type === 'checkbox') {
        event.target.closest('fieldset').disabled = !event.target.checked;
        updateMeal();
      }
      if (event.target.name === 'range') {
        history = [];
        q('.coach-thread').replaceChildren();
        q('textarea').placeholder = modes[mode][1];
      }
    };
    dialog.onsubmit = event => {
      event.preventDefault();
      if (busy || recording) return;
      const form = event.target;
      if (form.id === 'ai-settings') {
        const values = Object.fromEntries(new FormData(form));
        return run(async () => {
          await active().savePreferences(values);
          if (live()) { closeCurrent(); notify('AI preferences saved'); }
        },'Saving…',true);
      }
      if (form.id === 'ai-ask') {
        const message = q('textarea').value.trim();
        const span = q('[name=range]')?.value;
        const range = span === 'Month to date' ? Number(end.slice(-2)) : parseInt(span || '7',10);
        return run(() => ask(message,range),'Reviewing your request…');
      }
      if (form.id === 'ai-review') {
        const rows = all('fieldset').filter(el => !el.disabled).map(el => ({
          kind:el.dataset.kind,
          ...Object.fromEntries([...el.querySelectorAll('[name]')].map(input => [input.name,input.value])),
        }));
        run(async () => {
          if (!on()) throw new Error('AI is off.');
          const writes = reviewedWrites(rows);
          await active().approve(writes);
          if (live()) {
            const task = writes.find(([type,item]) => type === 'tasks' && item.subject);
            if (task && mode === 'study') {
              content.innerHTML = '<p>Tasks saved. Start with ' + esc(task[1].title) + '?</p>' + button('study','Start study',true);
              startStudyTask = task[1];
            } else {
              closeCurrent();
              notify(writes.length + (writes.length === 1 ? ' item saved' : ' items saved'));
            }
          }
        },'Saving selected items…',true);
      }
    };
  }
  return {
    open, strip, on,
    setPreferences(value, error = '') {
      prefs = value || {};
      warning = error;
      cache.clear();
      briefing = undefined;
      if (!on() && dialog.open && !dialog.querySelector('#ai-settings')) closeCurrent?.();
    },
    launcher: () => on() ? '<button type="button" data-ai="ask" class="coach-launch">✦ Ask Streak</button>' : '',
  };
}
