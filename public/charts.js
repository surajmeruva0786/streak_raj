import { duration } from './model.js';

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('en-IN', { day:'numeric', month:'short' });
const label = day => date.format(new Date(day + 'T12:00'));
const value = (metric, n) => !Number.isFinite(n) ? '—' : metric.key === 'study'
  ? duration(Math.round(n)) : number.format(n) + ' ' + metric.unit;
const escape = text => String(text).replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
const palette = ['#7959dc','#29a99c','#f4aa67','#5898de','#da7ba6','#a7a2bc'];
const sum = values => values.reduce((n,v) => n + v,0);

export function seriesStats({days,previous}, metric) {
  const read = d => d.values[metric.key];
  const current = days.map(read);
  const prior = previous.map(read);
  const logged = current.filter(Number.isFinite);
  const peak = logged.length ? Math.max(...logged) : null;
  const change = metric.average !== null && metric.previousAverage > 0
    ? Math.round(100 * (metric.average / metric.previousAverage - 1)) : null;
  const high = Math.max(1, peak, metric.target, ...prior);
  const base = 10 ** Math.floor(Math.log10(high/4));
  const step = ([1,2,2.5,5].find(n => n*base*4 >= high) ?? 10) * base;
  return { current, prior, peak, change, total:logged.length ? sum(logged) : null,
    max: metric.key === 'water' || metric.key === 'distance' ? step*4 : Math.ceil(step)*4 };
}

// A gap means no measurement. Never draw a line through missing dates.
export function trace(values,max,fill=false) {
  const parts = [];
  let points = [];
  function finish() {
    if (points.length > 1) {
      const path = 'M' + points.join(' L');
      parts.push(fill ? path + ' L' + points.at(-1)[0] + ',100 L' + points[0][0] + ',100 Z' : path);
    }
    points = [];
  }
  values.forEach((n,i) => {
    if (!Number.isFinite(n)) return finish();
    points.push([(i+.5)*100/values.length,100-100*n/max]);
  });
  finish();
  return parts.join(' ');
}

export function trend(overview, metric, selected) {
  const {days,previous,metrics} = overview;
  const {current,prior,peak,change,total,max} = seriesStats(overview,metric);
  const count = days.length;
  const target = metric.target;
  const currentIndex = days.indexOf(selected);
  const delta = change === null ? '' : '<span class="viz-delta">' + (change>0?'+':'') + change + '%</span>';
  const tip = i => label(days[i].day) + ' · ' + value(metric,current[i]) + '\n' +
    label(previous[i].day) + ' · ' + value(metric,prior[i]);
  const selector = '<select aria-label="Chart metric" data-chart-select>' + metrics.map(m =>
    '<option value="' + m.key + '"' + (m === metric ? ' selected' : '') + '>' + m.label + '</option>').join('') + '</select>';
  const ticks = Array.from({length:5},(_,i) => '<div class="viz-gridline" style="bottom:' + i*25 +
    '%"><span>' + number.format(max*i/4) + '</span></div>').join('');
  const dot = (n,cls) => Number.isFinite(n) ? '<i class="' + cls + '" style="bottom:' + 100*n/max + '%"></i>' : '';
  const points = days.map(({day},i) => '<button type="button" data-action="analysis:day:' + day +
    '" aria-pressed="' + (day === selected.day) + '" aria-label="' + escape(tip(i)) + '">' +
    (current[i] !== null && current[i-1] == null && current[i+1] == null
      ? '<span class="viz-stem" style="height:' + 100*current[i]/max + '%"></span>' : '') +
    dot(prior[i],'prior-dot') + dot(current[i],'now-dot') +
    '<span class="viz-tip" aria-hidden="true">' + escape(tip(i)) + '</span></button>').join('');
  const axis = days.map(({day},i) => '<span>' + (count === 7 || [1,7,14,21,28].includes(i) ? label(day) : '') + '</span>').join('');
  const datePicker = '<select aria-label="Day breakdown date" data-chart-day>' + days.map(({day}) =>
    '<option value="' + day + '"' + (day === selected.day ? ' selected' : '') + '>' + label(day) + '</option>').join('') + '</select>';
  const stat = (name,n) => '<div><small>' + name + '</small><strong>' + value(metric,n) + '</strong></div>';
  return '<div class="viz-head"><h2>' + metric.label + ' by day</h2>' + selector + '</div>' +
    '<div class="viz-avg"><b>' + value(metric,metric.average) + '</b>' + delta +
    '<small>Daily average · ' + metric.logged + '/' + count + ' days logged</small></div>' +
    '<div class="viz-key"><span>Current · ' + metric.unit + '</span><span>Previous · ' +
    value(metric,metric.previousAverage) + ' avg · ' + metric.previousLogged + '/' + count + ' days</span>' +
    (target === null ? '' : '<span>' + (metric.ceiling?'Limit ':'Goal ') + value(metric,target) + '</span>') + '</div>' +
    '<div class="viz-plot" style="--count:' + count + '">' + ticks +
    (target === null ? '' : '<div class="viz-goal" style="bottom:' + 100*target/max + '%"></div>') +
    '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">' +
    '<defs><linearGradient id="trend-fill" x2="0" y2="1"><stop stop-color="#8864fa" stop-opacity=".29"/>' +
    '<stop offset="1" stop-color="#8864fa" stop-opacity=".02"/></linearGradient></defs>' +
    '<path fill="url(#trend-fill)" d="' + trace(current,max,true) + '"/>' +
    '<path class="viz-line prior" d="' + trace(prior,max) + '"/><path class="viz-line" d="' + trace(current,max) + '"/></svg>' +
    '<div class="viz-points">' + points + '</div><div class="viz-axis">' + axis + '</div>' +
    (!metric.logged && !metric.previousLogged ? '<span class="viz-empty">No logs in either period</span>' : '') + '</div>' +
    '<div class="viz-stats">' + stat(datePicker,current[currentIndex]) + stat('Total',total) +
    stat(peak === null ? 'Peak' : 'Peak · ' + label(days[current.indexOf(peak)].day),peak) + '</div>';
}

export function subjectSplit(days) {
  const subjects = new Map();
  for (const {entries} of days) for (const item of entries) {
    if (item.kind === 'study' && item.seconds > 0) subjects.set(item.title,(subjects.get(item.title) || 0)+item.seconds);
  }
  const slices = [...subjects].sort((a,b) => b[1]-a[1]);
  if (slices.length > 6) slices.push(['Other subjects',sum(slices.splice(5).map(row=>row[1]))]);
  return slices;
}

const time = seconds => seconds < 60 ? seconds + 's' : duration(Math.round(seconds/60));
export function subjectsChart(days) {
  const slices = subjectSplit(days);
  const total = sum(slices.map(row=>row[1]));
  let offset = 0;
  const stops = slices.map(([,seconds],i) => {
    const start = offset;
    offset += seconds*100/total;
    return palette[i] + ' ' + start + '% ' + offset + '%';
  });
  return '<div class="viz-donut" style="--segments:' + (total ? 'conic-gradient(' + stops.join(',') + ')' : '#efedf6') +
    '"><div><strong>' + (total?time(total):'—') + '</strong><small>Total study</small></div></div>' +
    (total ? '<div class="viz-subjects">' + slices.map(([title,seconds],i) =>
      '<div><i style="background:' + palette[i] + '"></i><span>' + escape(title) + '</span><b>' + time(seconds) +
      '</b><small>' + Math.round(100*seconds/total) + '%</small></div>').join('') + '</div>'
      : '<p class="empty">No study sessions in this period.</p>');
}

function matrix(days,rows,legend) {
  return '<div class="viz-matrix" style="--count:' + days.length + '">' + rows.map(({name,score,cells,key}) =>
    '<div class="viz-row">' + (key ? '<button type="button" data-action="analysis:metric:' + key + '">' + escape(name) + '</button>'
      : '<span>' + escape(name) + '</span>') + '<b>' + score + '</b><div>' + cells.map(([status,description],i) =>
      '<i class="cell-' + status + '" role="img" aria-label="' + escape(label(days[i].day) + ' · ' + description) +
      '" title="' + escape(label(days[i].day) + ' · ' + description) + '"></i>').join('') + '</div></div>').join('') +
    '</div><div class="viz-foot"><span>' + label(days[0].day) + ' – ' + label(days.at(-1).day) + '</span>' +
    legend.map(([cls,text]) => '<span><i class="cell-' + cls + '"></i>' + text + '</span>').join('') + '</div>';
}

export function goalsChart({days,metrics}) {
  return matrix(days,metrics.filter(m => m.target !== null).map(m => ({
    name:m.label,key:m.key,score:m.logged ? m.hits + '/' + m.logged : '—',
    cells:days.map(d => {
      const n = d.values[m.key];
      if (n === null) return ['off','No log'];
      const hit = m.ceiling ? n <= m.target : n+1e-9 >= m.target;
      return [hit?'done':'missed',value(m,n) + (m.ceiling?' · Limit ':' · Goal ') + value(m,m.target)];
    }),
  })),[['done','On goal'],['missed','Outside goal'],['off','No log']]);
}

export function habitsChart(days,results) {
  if (!results.length) return '<p class="empty">No scheduled habits in this period.</p>';
  return matrix(days,results.map(({habit,statuses,done,total}) => ({
    name:habit.title, score:done + '/' + total, cells:statuses.map(status=>[status,status]),
  })),[['done','Done'],['missed','Missed'],['due','Due'],['off','Off']]);
}

export function trainingChart({metrics,days}) {
  return '<div class="viz-training">' + metrics.filter(m=>m.target === null).map(m => {
    const series = days.map(d=>d.values[m.key]);
    const max = Math.max(1,...series);
    return '<button type="button" data-action="analysis:metric:' + m.key + '"><span>' + m.label +
      '</span><b>' + value(m,m.logged ? sum(series) : null) + '</b><span class="viz-bars">' +
      series.map((n,i) => '<i class="' + (n === null ? 'no-log' : 'logged') + '" title="' + label(days[i].day) + ' · ' + value(m,n) + '" style="height:' +
        (n === null ? 0 : n*100/max) + '%"></i>').join('') + '</span></button>';
  }).join('') + '</div>';
}

export function ring(name,done,total) {
  return '<div><div class="viz-ring" style="--ratio:' + (total ? 100*done/total : 0) + '%"><strong>' +
    (total ? Math.round(done*100/total)+'%' : '—') + '</strong></div><b>' + name + '</b><small>' +
    (total ? done + ' of ' + total + ' complete' : 'None due') + '</small></div>';
}
