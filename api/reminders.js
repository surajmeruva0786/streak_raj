import { createHash } from 'node:crypto';

const hash = s => createHash('sha256').update(s).digest('hex');
const hosts = ['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'];
export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      hosts.includes(url.hostname) && sub.endpoint.length < 2048 &&
      /^[\w-]{87}$/.test(sub.keys.p256dh) && /^[\w-]{22}$/.test(sub.keys.auth);
  } catch { return false; }
}

export async function accountFor(db, user) {
  if (!user?.uid || !user.email_verified || !user.email || user.firebase?.sign_in_provider !== 'google.com') return;
  const link = (await db.collection('googleAccess').doc(user.email.toLowerCase()).get()).data();
  const id = link?.accountId;
  return id && !['streakraj-initial-raj','streakraj-initial-raji'].includes(id) ? id : 'google-' + user.uid;
}

export function reminder(task, uid, now) {
  if (task.done || !Number.isFinite(task.remind) || task.remind > now || now-task.remind > 600000) return;
  return { uid, body:String(task.title).slice(0,140), tag:'streak.reminded.' + uid + '.' + task.id + '.' + task.remind };
}

export async function dispatch(db, send) {
  const now = Date.now();
  const devices = await db.collection('pushDevices').get();
  const accounts = new Map();
  let failures = 0;
  for (const device of devices.docs) {
    const { uid, subscription, email, userId } = device.data();
    if (!accounts.has(uid)) {
      const tasks = await db.collection('accounts').doc(uid).collection('tasks')
        .where('remind','>=',now-600000).where('remind','<=',now).get();
      accounts.set(uid,tasks.docs.map(doc => reminder(doc.data(),uid,now)).filter(Boolean));
    }
    if (!accounts.get(uid).length) continue;
    // Recheck linked access before delivering any account data.
    const link = (await db.collection('googleAccess').doc(email).get()).data();
    if (uid !== 'google-' + userId && link?.accountId !== uid) {
      await device.ref.delete();
      continue;
    }
    for (const message of accounts.get(uid)) {
      const receipt = db.collection('pushReceipts').doc(hash(device.id + message.tag));
      const claimed = await db.runTransaction(async tx => {
        const record = (await tx.get(receipt)).data();
        if (record?.until > now) return false;
        tx.set(receipt,{ until:now+90000, expiresAt:new Date(now+86400000) });
        return true;
      });
      if (!claimed) continue;
      try {
        await send(subscription,message);
        await receipt.update({until:now+86400000});
      } catch (error) {
        if ([404,410].includes(error.statusCode)) {
          await device.ref.delete();
          break;
        }
        await receipt.delete();
        failures++;
      }
    }
  }
  await db.collection('pushStatus').doc('scheduler').set({at:now});
  return failures;
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  const env = process.env;
  const fail = (status,error) => res.status(status).json({error});
  if (req.method !== 'POST') return fail(405,'Use POST.');
  const auth = req.headers.authorization;
  const cron = env.CRON_SECRET && auth === 'Bearer ' + env.CRON_SECRET;
  if (!cron && !auth?.startsWith('Bearer ')) return fail(401,'Sign in again.');
  if (!env.FIREBASE_ADMIN_CREDENTIALS || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT)
    return fail(503,'Background delivery needs server setup.');
  try {
    const { firebaseAdmin } = await import('../scripts/firebase-admin.mjs');
    const { getAuth } = await import('firebase-admin/auth');
    const { default:push } = await import('web-push');
    const { app, db } = firebaseAdmin();
    const send = (sub,message) => push.sendNotification(sub,JSON.stringify(message),{
      TTL:600, timeout:8000,
      vapidDetails:{subject:env.VAPID_SUBJECT,publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY},
    });
    if (cron) {
      const failures = await dispatch(db,send);
      return res.status(failures ? 503 : 200).json({failures});
    }
    const user = await getAuth(app).verifyIdToken(auth.slice(7)).catch(() => null);
    const uid = await accountFor(db,user);
    if (!uid) return fail(401,'Sign in again.');
    const { subscription, action } = req.body || {};
    if (!validSubscription(subscription)) return fail(400,'Unsupported push provider.');
    const ref = db.collection('pushDevices').doc(hash(subscription.endpoint));
    if (action === 'disable') {
      await db.runTransaction(async tx => {
        if ((await tx.get(ref)).data()?.userId === user.uid) tx.delete(ref);
      });
      return res.json({disabled:true});
    }
    if (action === 'enable') {
      await send(subscription,{uid,body:'Test notification received.',tag:'streak-test'});
      await ref.set({uid,userId:user.uid,email:user.email.toLowerCase(),subscription});
    } else if (action !== 'status') return fail(400,'Unknown action.');
    const device = (await ref.get()).data();
    const scheduler = (await db.collection('pushStatus').doc('scheduler').get()).data();
    return res.json({registered:device?.uid === uid && device.userId === user.uid, scheduled:Date.now()-scheduler?.at < 180000});
  } catch {
    return fail(503,'Could not verify background delivery. Check server setup.');
  }
}
