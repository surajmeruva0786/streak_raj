import { pushKey } from './config.js';

export function createAlerts({account,token,notify,render,current}) {
  const supported = 'Notification' in window;
  const worker = navigator.serviceWorker?.register('./reminders.js')
    .then(() => navigator.serviceWorker.ready).catch(() => null);
  let status = '';
  let busy = false;
  const uid = account.accountId;
  const permission = () => supported && Notification.permission === 'granted';
  const binding = async id => {
    const cache = await caches.open('streak-alerts');
    if (id) await cache.put('/alert-owner',new Response(id));
    else await cache.delete('/alert-owner');
  };
  // A different Google account must opt in separately on a shared device.
  if (worker && 'caches' in window) {
    caches.open('streak-alerts').then(async cache => {
      const owner = await (await cache.match('/alert-owner'))?.text();
      if (owner && owner !== uid && current()) await binding(null);
    }).catch(() => {});
  }
  async function api(action,sub) {
    const response = await fetch('/api/reminders',{method:'POST',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json', Authorization:'Bearer ' + await token()},
      body:JSON.stringify({action,subscription:sub.toJSON()})});
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.error || 'Background service unavailable.');
    return result;
  }
  async function show(body,tag) {
    const registration = await worker;
    if (!current() || !permission()) return;
    if (registration?.active) {
      registration.active.postMessage({type:'local-alert',uid,body,tag});
    } else {
      const notice = new Notification('StreakRaj',{body,tag});
      notice.onclick = () => { window.focus(); location.hash = 'tasks'; };
    }
  }
  async function disable() {
    if (!worker) return;
    await binding(null).catch(() => {});
    const sub = await (await worker)?.pushManager?.getSubscription();
    if (sub) {
      const unregister = api('disable',sub).catch(() => {});
      await sub.unsubscribe();
      await unregister;
    }
    status = '';
  }
  async function update(action) {
    if (busy || !supported) return;
    busy = true;
    try {
      if (action === 'disable') return await disable();
      if (action === 'test') return await show('Test notification received.','streak-test');
      if (action === 'enable' && !permission()) await Notification.requestPermission();
      if (!permission()) return;
      const registration = await worker;
      if (!registration?.pushManager || !pushKey) {
        if (action === 'enable') await show('Open-page reminders are enabled.','streak-test');
        return;
      }
      let sub = await registration.pushManager.getSubscription();
      if (!current()) return;
      if (action === 'enable') {
        sub ??= await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushKey});
        await binding(uid);
      }
      if (!sub) return;
      const result = await api(action,sub);
      if (!current()) return;
      await binding(result.registered ? uid : null);
      status = result.registered ? result.scheduled ? 'Background push registered. Scheduler active.'
        : 'Push registered. Waiting for the server scheduler.' : '';
    } catch (error) {
      status = 'Background delivery unverified.';
      if (action !== 'status') notify(error.message);
    } finally {
      busy = false;
      if (current()) render();
    }
  }
  function label() {
    if (!supported) return 'This browser supports in-page reminders only.';
    if (Notification.permission === 'denied') return 'Notifications blocked. Allow them in site settings and try again.';
    if (!permission()) return 'Enable device alerts for task reminders.';
    return status || 'Open-page alerts enabled. ' + (pushKey ? 'Enable background delivery on this device.' : 'Background push needs server setup.');
  }
  return {update,disable,label,permission,supported,show};
}
