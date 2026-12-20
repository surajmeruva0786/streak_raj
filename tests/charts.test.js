import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalysis } from '../public/analysis.js';
import { targets } from '../public/model.js';
import { goalsChart, subjectsChart, subjectSplit, trainingChart, trend, trace, seriesStats, ring } from '../public/charts.js';

const end = '2026-12-15';
const steps = (day,n) => ({at:Date.parse(day+'T12:00'),id:day,kind:'steps',steps:n});

test('a missing day breaks the chart path but zero remains plotted', () => {
  const series = [2,0,null,1,3];
  assert.equal(trace(series,4),'M10,50 L30,100 M70,75 L90,25');
  assert.equal(trace(series,4,true).split('Z').length,3);
  assert.equal(trace([null,1,null],4),'');
});

test('period comparison aligns dates and uses only logged days', () => {
  const overview = buildAnalysis([steps('2026-12-08',1200),steps('2026-12-14',3000),steps(end,0)],targets,end,7);
  const metric = overview.metrics.find(m=>m.key==='steps');
  const stats = seriesStats(overview,metric);
  assert.equal(stats.total,3000);
  assert.equal(stats.peak,3000);
  assert.equal(stats.change,25);
  assert.equal(stats.prior.at(-1),1200);
  assert.equal(stats.current.at(-1),0);
  assert.ok(stats.max >= targets.steps);
  assert.match(trend(overview,metric,overview.days.at(-1)),/\+25%/);
  const zero = buildAnalysis([steps('2026-12-08',0),steps(end,500)],targets,end,7);
  assert.equal(seriesStats(zero,zero.metrics.find(m=>m.key==='steps')).change,null);
});

test('all empty 30-day charts stay finite and offer every day', () => {
  const overview = buildAnalysis([],targets,end,30);
  for (const metric of overview.metrics) {
    const html = trend(overview,metric,overview.days.at(-1));
    assert.equal(html.match(/data-action="analysis:day:/g).length,30);
    assert.doesNotMatch(html,/NaN|Infinity|undefined/);
    assert.match(html,/No logs in either period/);
  }
  assert.match(ring('Goals',0,0),/None due/);
  assert.match(trainingChart(overview),/no-log/);
});

test('calories use a ceiling, protein a minimum, unlogged dates neither', () => {
  const overview = buildAnalysis([{id:'f',kind:'food',at:Date.parse(end+'T12:00'),calories:1850,protein:80}],targets,end,7);
  const html = goalsChart(overview);
  assert.match(html,/cell-missed"[^>]+1,850 kcal · Limit 1,800 kcal/);
  assert.match(html,/cell-done"[^>]+80 g · Goal 70 g/);
  assert.match(html,/cell-off"[^>]+No log/);
});
test('study chart groups long tails, preserves total seconds and escapes titles', () => {
  const days = [{entries:Array.from({length:8},(_,i)=>({kind:'study',title:'<subject>'+i,seconds:60*(i+1)}))}];
  const slices = subjectSplit(days);
  assert.equal(slices.length,6);
  assert.deepEqual(slices.at(-1),['Other subjects',360]);
  assert.equal(slices.reduce((n,s)=>n+s[1],0),2160);
  const html = subjectsChart(days);
  assert.doesNotMatch(html,/<subject>/);
  assert.match(html,/36m/);
});
