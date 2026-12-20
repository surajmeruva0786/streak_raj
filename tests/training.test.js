import test from 'node:test';
import assert from 'node:assert/strict';
import { progress, readSeries, setsOf } from '../public/training.js';
import { totals, targets, dateKey } from '../public/model.js';
import { buildAnalysis } from '../public/analysis.js';
import { indexHabitEntries, habitDay } from '../public/habits.js';

function rows(mode, values) {
  const fields = new FormData();
  for (const row of values) for (const [key,value] of Object.entries(row)) fields.append(key,value);
  return readSeries(fields,mode);
}
const base = {id:'g',at:Date.now(),kind:'training',mode:'Gym',title:'Squats'};
const gym = {...base,series:rows('Gym',[{weight:75,reps:8,hold:''},{weight:72.5,reps:6,hold:''}])};
const mma = {...base,id:'m',mode:'MMA',title:'Sparring',series:rows('MMA',[{seconds:180,effort:8},{seconds:90,effort:''}])};
test('unequal sets and rounds feed progress, goals, habits and analysis independently',() => {
  const entries = [gym,mma];
  assert.equal(totals(entries).squats,14);
  assert.equal(totals(entries).sets,2);
  assert.equal(indexHabitEntries(entries).get(habitDay()).squats,14);
  const [lift,fight] = progress(entries);
  assert.equal(lift.load,75);
  assert.equal(lift.volume,1035);
  assert.equal(fight.seconds,270);
  const stats = buildAnalysis(entries,targets,dateKey(),7).days.at(-1).values;
  assert.equal(stats.volume,1035);
  assert.equal(stats.mma,4.5);
  assert.equal(stats.rounds,2);
});
test('legacy logs, calisthenics holds and machine variants stay separate',() => {
  const old = {...base,sets:3,reps:5,weight:60};
  const hold = {...base,mode:'Calisthenics',title:'L-sit',series:rows('Calisthenics',[{hold:25,weight:'',reps:''}])};
  assert.equal(setsOf(old).length,3);
  const groups = progress([gym,old,hold,{...old,title:'Smith squats'}]);
  assert.equal(groups.length,3);
  assert.equal(groups[0].volume,1935);
  assert.equal(groups[1].hold,25);
});
test('reject empty, fractional or negative reps and invalid rounds',() => {
  for (const reps of [0,1.5,-1,'bad']) assert.throws(() => rows('Gym',[{weight:60,reps,hold:''}]));
  assert.throws(() => rows('MMA',[{seconds:0,effort:1}]));
  assert.throws(() => rows('MMA',[{seconds:20,effort:11}]));
});
