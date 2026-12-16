import test from 'node:test';
import assert from 'node:assert/strict';
import { completion, handler, takeSlot } from '../api/ai.js';
import { contextFor, reviewedWrites } from '../public/coach-data.js';
import { blank, entriesForDay, totals } from '../public/model.js';
import { indexHabitEntries, everyDay } from '../public/habits.js';

const day = '2026-12-15', at = day + 'T12:00';
const rows = [
  { kind:'steps', day, steps:'8500', id:'untrusted', accountId:'other' },
  { kind:'study', title:'OS', minutes:'120', at },
  { kind:'training', title:'Push-ups', sets:'3', reps:'10', hold:'0', weight:'0', mode:'Quick set', at },
  { kind:'water', litres:'1.5', at },
  { kind:'food', calories:'620', protein:'30', title:'Lunch', at },
  { kind:'run', distance:'5', minutes:'30', title:'Run', at },
  { kind:'task', title:'Revise', subject:'CN', due:at, remind:day+'T11:00' },
  { kind:'goal', title:'Exam', deadline:day, nextStep:'Practice' },
];
test('reviewed drafts build only supported records and preserve step overwrite and water logic', () => {
  let id = 0;
  const writes = reviewedWrites(rows, () => String(++id));
  assert.equal(writes[0][1].id, 'steps-total-' + day);
  assert.equal(writes[0][1].accountId, undefined);
  const entries = writes.slice(0,6).map(w => w[1]);
  entries.push({ id:'old', kind:'steps', at:Date.parse(at), steps:500 });
  assert.deepEqual(totals(entriesForDay(entries,day)), {
    steps:8500, seconds:7200, sets:3, pushUps:30, squats:0, water:1.5, calories:620, protein:30,
  });
  assert.equal(writes[5][1].mode,'Run');
  assert.equal(writes[6][0],'tasks');
  assert.equal(writes[6][1].remind,Date.parse(day+'T11:00'));
  assert.equal(writes[7][0],'personalGoals');
  assert.equal(writes[7][1].progress,0);
  assert.equal(reviewedWrites([{ kind:'steps',steps:'0',day }])[0][1].steps,0);
});
test('no empty, duplicate, malformed or destructive AI writes', () => {
  for (const invalid of [[],[rows[0],rows[0]], [{kind:'delete'}], [{kind:'__proto__'}],
    [{...rows[0],steps:1.5}], [{...rows[1],minutes:-1}], [{...rows[2],reps:0}],
    [{...rows[7],deadline:'2026-02-30'}], [{...rows[4],calories:''}], [{...rows[5],distance:Infinity}]]) {
    assert.throws(() => reviewedWrites(invalid));
  }
});
test('summary uses logged days, actual habit components and scoped preferences without IDs or notes', () => {
  const data = blank();
  data.entries = reviewedWrites(rows).slice(0,6).map(([,record]) => ({ ...record, note:'private-note' }));
  data.tasks = [{ title:'private-task', id:'private-id', done:false }];
  data.habits = [{ title:'Move', id:'private-id', versions:[{ from:day, source:'movement',
    days:everyDay, target:{ steps:8000,pushUps:20,squats:10 } }] }];
  const args = { data, end:day, range:7, now:Date.parse(at),
    habits:{ today:'2026-12-16',checks:new Set(),activity:indexHabitEntries(data.entries) },
    preferences:{ allergies:'private-food',personal:'private-context' } };
  const summary = contextFor({ ...args, mode:'report' });
  assert.equal(summary.metrics.study.avg,120);
  assert.equal(summary.metrics.study.logged,1);
  assert.equal(summary.metrics.steps.previousAvg,null);
  assert.equal(summary.study.sessions,1);
  assert.equal(summary.study.withStepGoal.days,0);
  assert.equal(summary.study.belowStepGoal.days,1);
  assert.deepEqual(summary.habits[0].gaps,{ squats:1 });
  assert.doesNotMatch(JSON.stringify(summary),/private-id|private-note|private-food/);
  for (const mode of ['food','log']) assert.doesNotMatch(JSON.stringify(contextFor({ ...args, mode })),/private-/);
  assert.doesNotMatch(JSON.stringify(contextFor({ ...args, mode:'meals' })),/private-task|private-id|private-note/);
});
const env = { GROQ_API_KEY:'server-only-test', FIREBASE_PROJECT_ID:'test' };
const valid = { uid:'viewer', email_verified:true, firebase:{ sign_in_provider:'google.com' } };
async function call(body, user = valid, send = () => { throw new Error('Unexpected request'); }, config = env) {
  const res = { setHeader() {}, status(n) { this.code=n; return this; }, json(value) { this.value=value; } };
  await handler(async () => user, send, config)({ method:'POST', headers:{ authorization:'Bearer abc' }, body },res);
  return res;
}
test('AI gateway checks verified Google identity and caps payload before contacting Groq', async () => {
  for (const invalid of [null,{...valid,email_verified:false},{...valid,firebase:{sign_in_provider:'password'}}]) {
    assert.equal((await call({ mode:'ask' },invalid)).code,401);
  }
  assert.equal((await call({ mode:'delete' })).code,400);
  assert.equal((await call({ mode:'ask',message:'x'.repeat(1501) })).code,400);
  assert.equal((await call({ mode:'voice',format:'txt',audio:'abc' })).code,400);
  assert.equal((await call({ mode:'ask' },valid,undefined,{})).code,503);
});
test('Groq key stays server-side and read-only modes cannot offer writes', async () => {
  const response = await call({ mode:'report',message:'review',model:'other' },valid,async (url,init) => {
    assert.ok(url.endsWith('/chat/completions'));
    assert.equal(init.headers.Authorization,'Bearer server-only-test');
    const payload = JSON.parse(init.body);
    assert.equal(payload.model,'openai/gpt-oss-20b');
    assert.equal(payload.response_format.json_schema.strict,true);
    return Response.json({ choices:[{message:{ content:JSON.stringify({answer:'OK',drafts:rows}) }}] });
  });
  assert.deepEqual(response.value,{answer:'OK',drafts:[]});
  const study = completion('study','help',{}).response_format.json_schema.schema;
  assert.deepEqual(study.properties.drafts.items.properties.kind.enum,['task']);
  assert.equal((await call({ mode:'log' },valid,async () => new Response('',{status:429}))).code,429);
});
test('voice returns only editable transcript and rate windows are per user', async () => {
  const response = await call({mode:'voice',audio:'YWJj',format:'webm'},valid,async (url,init) => {
    assert.ok(url.endsWith('/audio/transcriptions'));
    assert.equal(init.body.get('file').size,3);
    assert.equal(init.body.get('model'),'whisper-large-v3-turbo');
    return Response.json({text:'30 squats'});
  });
  assert.deepEqual(response.value,{answer:'30 squats',drafts:[]});
  for (let i=0;i<6;i++) assert.equal(takeSlot('A',100),true);
  assert.equal(takeSlot('A',100),false);
  assert.equal(takeSlot('B',100),true);
  assert.equal(takeSlot('A',60100),true);
});

test('smart log escapes responses and writes the edited total only after approval', async t => {
  const { createCoach } = await import('../public/coach.js');
  const nodes = {
    '.coach-content': {}, '.coach-status': {}, '.coach-thread': {}, textarea:{ value:'8500 steps' },
  };
  const dialog = {
    showModal() { this.open = true; }, close() { this.open = false; },
    querySelector: key => nodes[key],
    querySelectorAll(key) {
      if (key === '.ai-question') return [{ scrollIntoView() {} }];
      if (key === 'fieldset') return [{ dataset:{kind:'steps'}, querySelectorAll:() =>
        [{name:'steps',value:'7950'},{name:'day',value:day}] }];
      return [];
    },
  };
  const original = globalThis.document;
  globalThis.document = { querySelector:() => dialog };
  t.after(() => { globalThis.document = original; });
  const writes = [];
  const coach = createCoach({
    snapshot:() => ({ day, data:blank(), range:0 }),
    active:() => ({ approve:items => writes.push(...items) }),
    token: async () => 'test-token', notify:() => {},
  });
  const request = t.mock.method(globalThis,'fetch',async () =>
    Response.json({ answer:'<script>bad()</script>', drafts:[{ kind:'steps',steps:8500,at }] }));
  coach.open('log');
  assert.equal(request.mock.calls.length,0);
  await dialog.onsubmit({ preventDefault() {},target:{id:'ai-ask'} });
  assert.equal(request.mock.calls.length,1);
  assert.equal(writes.length,0);
  assert.match(nodes['.coach-thread'].innerHTML,/&lt;script&gt;/);
  assert.match(nodes['.coach-thread'].innerHTML,/8500/);
  dialog.onsubmit({ preventDefault() {},target:{id:'ai-review'} });
  await new Promise(setImmediate);
  assert.equal(writes.length,1);
  assert.equal(writes[0][1].steps,7950);
  assert.equal(dialog.open,false);
  coach.setPreferences({enabled:'Off'});
  assert.equal(coach.launcher(),'');
  coach.open('log');
  assert.equal(dialog.open,false);
});

test('30-day Ask Streak summary survives an outage and retries without caching the failure', async t => {
  const { createCoach, isSummary } = await import('../public/coach.js');
  const question = 'give me a summary of me';
  assert.equal(isSummary(question),true);
  assert.equal(isSummary('log 50 squats and give me a summary'),false);
  const nodes = {
    '.coach-content': {}, '.coach-status': {}, '.coach-thread': {}, textarea:{ value:question },
    '[name=range]': { value:'30 days' },
  };
  const dialog = {
    showModal() { this.open = true; }, close() { this.open = false; },
    querySelector: key => nodes[key],
    querySelectorAll: key => key === '.ai-question' ? [{ scrollIntoView() {} }] : [],
  };
  const original = globalThis.document;
  globalThis.document = { querySelector:() => dialog };
  t.after(() => { globalThis.document = original; });
  const data = blank();
  data.entries = [{id:'recent',at:Date.parse(at),kind:'study',title:'OS',seconds:5400}];
  const coach = createCoach({
    snapshot:() => ({ day, data, range:0, ready:true, habits:{today:day,checks:new Set(),activity:new Map()} }),
    active:() => ({ aiEntries:async () => [{id:'older',at:Date.parse('2026-11-16T12:00'),kind:'study',title:'OS',seconds:3600}] }),
    token:async () => 'test-token',
  });
  let attempts = 0;
  t.mock.method(globalThis,'fetch',async (_url,init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.mode,'summary');
    assert.equal(body.context.period.days,30);
    assert.equal(body.context.metrics.study.total,150);
    assert.equal(body.context.daily,undefined);
    if (++attempts === 1) return Response.json({error:'Groq timed out.'},{status:504});
    const response = await call(body,{...valid,uid:'summary'},async (_url,req) => {
      const payload = JSON.parse(req.body);
      assert.equal(payload.response_format,undefined);
      return Response.json({choices:[{message:{content:'Your most studied subject was OS.'}}]});
    });
    return Response.json(response.value);
  });
  coach.open('ask');
  const submit = () => dialog.onsubmit({preventDefault(){},target:{id:'ai-ask'}});
  await submit();
  assert.match(nodes['.coach-thread'].innerHTML,/150 min total.*2 logged days/);
  assert.match(nodes['.coach-thread'].innerHTML,/AI unavailable/);
  dialog.close();
  nodes.textarea.value = question;
  coach.open('ask');
  await submit();
  assert.match(nodes['.coach-thread'].innerHTML,/most studied subject was OS/);
  assert.equal(attempts,2);
});

test('rejected structured requests retry once and keep draft review restrictions', async () => {
  const formats = [];
  const response = await call({mode:'study',message:'Plan revision'}, {...valid,uid:'retry'}, async (_url,init) => {
    formats.push(JSON.parse(init.body).response_format.type);
    if (formats.length === 1) return new Response('',{status:400});
    return Response.json({ choices:[{message:{content:JSON.stringify({answer:'Revision',drafts:[{kind:'task',title:'Revise'}]})}}] });
  });
  assert.deepEqual(formats,['json_schema','json_object']);
  assert.equal(response.value.drafts[0].kind,'task');
  const denied = await call({mode:'ask'}, {...valid,uid:'denied'}, async () => new Response('private data',{status:403}));
  assert.match(denied.value.error,/permissions/);
  assert.doesNotMatch(denied.value.error,/private data/);
});
