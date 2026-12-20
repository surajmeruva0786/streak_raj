import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import handler, { validSubscription, accountFor, reminder, dispatch } from '../api/reminders.js';

test('reject untrusted push endpoints and unauthenticated dispatch',async () => {
  const sub = {keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)},endpoint:'https://fcm.googleapis.com/fcm/send/example'};
  assert.ok(validSubscription(sub));
  for (const endpoint of ['http://fcm.googleapis.com','https://fcm.googleapis.com.evil.test','https://localhost','https://fcm.googleapis.com:8080']) {
    assert.equal(validSubscription({...sub,endpoint}),false);
  }
  const res = {setHeader(){},status(code){this.code = code;return this;},json(){}};
  await handler({method:'POST',headers:{}},res);
  assert.equal(res.code,401);
});
test('resolve account from verified identity and ignore retired links',async () => {
  const user = {email:'EXAMPLE@test.com',uid:'abc',email_verified:true,firebase:{sign_in_provider:'google.com'}};
  let accountId = 'streakraj-initial-raj';
  const db = {collection:()=>({doc:()=>({get:async()=>({data:()=>({accountId})})})})};
  assert.equal(await accountFor(db,user),'google-abc');
  accountId = 'linked';
  assert.equal(await accountFor(db,user),'linked');
  assert.equal(await accountFor(db,{...user,email_verified:false}),undefined);
});
test('only unfinished tasks inside the delivery window qualify',() => {
  const task = {id:'t',title:'Gym',remind:1000};
  for (const time of [999,601001]) assert.equal(reminder(task,'a',time),undefined);
  assert.equal(reminder({...task,done:true},'a',1100),undefined);
  assert.equal(reminder(task,'a',1000).tag,'streak.reminded.a.t.1000');
});
test('overlapping checks deduplicate per device and rescheduling creates a new alert',async () => {
  const task = {id:'task',title:'Train',remind:Date.now()-10000};
  const receipts = new Map();
  const device = {id:'one',data:()=>({uid:'google-u',userId:'u',email:'u@example.test',subscription:{}})};
  const db = {
    collection(name) {
      if (name === 'pushDevices') return {get:async()=>({docs:[device]})};
      if (name === 'accounts') return {doc:()=>({collection:()=>({where(){return this;},get:async()=>({docs:[{data:()=>task}]})})})};
      if (name === 'googleAccess') return {doc:()=>({get:async()=>({data:()=>null})})};
      return {doc:key=>({key,set:value=>receipts.set(key,value),update:value=>receipts.set(key,value)})};
    },
    runTransaction:fn=>fn({get:ref=>({data:()=>receipts.get(ref.key)}),set:(ref,value)=>ref.set(value)}),
  };
  const sent = [];
  const send = (_,msg)=>sent.push(msg);
  await dispatch(db,send);
  await dispatch(db,send);
  task.remind++;
  await dispatch(db,send);
  assert.equal(sent.length,2);
});
test('worker filters other accounts and deduplicates foreground and push delivery',async () => {
  const events = {}, sent = [], store = new Map([['/alert-owner',new Response('a')]]);
  const cache = {match:async k=>store.get(k)?.clone(),put:(k,v)=>store.set(k,v),keys:async()=>[]};
  const self = { addEventListener:(name,fn)=>events[name]=fn,registration:{showNotification:(_,options)=>sent.push(options)} };
  vm.runInNewContext(readFileSync('public/reminders.js','utf8'),{self,caches:{open:async()=>cache},Response,URL});
  const push = data => new Promise(resolve=>events.push({data:{json:()=>data},waitUntil:resolve}));
  const message = {type:'local-alert',uid:'a',body:'Gym',tag:'tag'};
  await push({...message,uid:'b'});
  assert.equal(sent.length,0);
  await new Promise(resolve=>events.message({data:message,waitUntil:resolve}));
  await push(message);
  assert.equal(sent.length,1);
});
