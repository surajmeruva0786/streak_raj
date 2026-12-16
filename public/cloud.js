const sdk = 'https://www.gstatic.com/firebasejs/13.4.0/';
const retiredAccounts = new Set(['streakraj-initial-raj', 'streakraj-initial-raji']);

export async function connect(config) {
  const [app, auth, firestore] = await Promise.all([
    import(sdk + 'firebase-app.js'),
    import(sdk + 'firebase-auth.js'),
    import(sdk + 'firebase-firestore.js'),
  ]);
  const instance = app.initializeApp(config);
  const session = auth.getAuth(instance);
  const google = new auth.GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });
  const agent = globalThis.navigator?.userAgent ?? '';
  const useLongPolling = /AppleWebKit/.test(agent) && /Safari/.test(agent)
    && !/Chrome|Chromium|Edg|OPR|Android/.test(agent);
  const db = firestore.initializeFirestore(instance, {
    localCache: firestore.memoryLocalCache(),
    // Safari can leave a buffered Firestore stream open without delivering snapshots.
    ...(useLongPolling ? { experimentalForceLongPolling: true } : {}),
  });
  return {
    watchSession(callback, onError) {
      return auth.onIdTokenChanged(session, callback, onError);
    },
    signIn: () => auth.signInWithPopup(session, google),
    async aiToken(email) {
      const user = session.currentUser;
      if (!user || user.email?.toLowerCase() !== email.toLowerCase()) throw new Error('Sign in again.');
      const token = await user.getIdToken();
      if (session.currentUser !== user) throw new Error('Account changed.');
      return token;
    },
    signOut: () => auth.signOut(session),
    async getLinkedAccount(email) {
      const snapshot = await firestore.getDocFromServer(firestore.doc(db, 'googleAccess', email));
      const link = snapshot.data();
      if (link && !retiredAccounts.has(link.accountId)) return link;
    },
    async reconnect() {
      await firestore.disableNetwork(db);
      await firestore.enableNetwork(db);
    },
    forAccount(accountId, onError) {
      const root = ['accounts', accountId];
      const ref = (type, id) => firestore.doc(db, ...root, type, id);
      const collection = (type) => firestore.collection(db, ...root, type);
      const values = (snapshot) => snapshot.docs.map((doc) => doc.data());
      const watch = (type, callback, onWatchError = onError) => firestore.onSnapshot(collection(type),
        (snapshot) => callback(values(snapshot)), onWatchError);

      return {
        watch,
        watchEntries(start, end, callback, onWatchError = onError) {
          const query = firestore.query(collection('entries'),
            firestore.where('at', '>=', start), firestore.where('at', '<', end));
          return firestore.onSnapshot(query, { includeMetadataChanges: true },
            (snapshot) => callback(values(snapshot), snapshot.metadata), onWatchError);
        },
        watchValue(id, callback, onWatchError = onError) {
          return firestore.onSnapshot(ref('settings', id), (snapshot) => {
            callback(snapshot.data()?.value);
          }, onWatchError);
        },
        async aiEntries(start, end) {
          return values(await firestore.getDocsFromServer(firestore.query(collection('entries'),
            firestore.where('at', '>=', start), firestore.where('at', '<', end))));
        },
        async approve(writes) {
          const batch = firestore.writeBatch(db);
          for (const [type, item] of writes) batch.set(ref(type, item.id), item);
          await batch.commit();
        },
        savePreferences: value => firestore.setDoc(ref('settings', 'ai'), { value }),
        async reports() {
          return (await firestore.getDocFromServer(ref('settings', 'reports'))).data()?.value ?? [];
        },
        saveReport(report) {
          const target = ref('settings', 'reports');
          return firestore.runTransaction(db, async tx => {
            const items = (await tx.get(target)).data()?.value ?? [];
            tx.set(target, { value: [report, ...items.filter(r => r.id !== report.id)].slice(0,24) });
          });
        },
        put: (type, item) => firestore.setDoc(ref(type, item.id), item),
        update: (type, id, values) => firestore.updateDoc(ref(type, id), values),
        remove: (type, id) => firestore.deleteDoc(ref(type, id)),
        async deleteHabit(id) {
          const habit = ref('habits', id);
          const exists = await firestore.runTransaction(db, async (transaction) => {
            const snapshot = await transaction.get(habit);
            if (!snapshot.exists()) return false;
            if (!snapshot.data().deleting) {
              transaction.set(ref('habitDeletions', id), { id });
              transaction.update(habit, { deleting: true });
            }
            return true;
          });
          if (!exists) return;

          const checks = firestore.query(collection('habitChecks'),
            firestore.where('habitId', '==', id), firestore.limit(20));
          while (true) {
            const snapshot = await firestore.getDocsFromServer(checks);
            if (snapshot.empty) break;
            const batch = firestore.writeBatch(db);
            for (const check of snapshot.docs) batch.delete(check.ref);
            await batch.commit();
          }
          await firestore.runTransaction(db, async (transaction) => {
            if ((await transaction.get(habit)).exists()) transaction.delete(habit);
          });
        },
        goals: (value) => firestore.setDoc(ref('settings', 'goals'), { value }),
        timer(operation) {
          return firestore.runTransaction(db, async (transaction) => {
            const timer = ref('settings', 'timer');
            const current = (await transaction.get(timer)).data()?.value ?? null;
            const next = operation(current);
            if (next.entry) transaction.set(ref('entries', next.entry.id), next.entry);
            transaction.set(timer, { value: next.timer });
          });
        },
        async export() {
          const types = ['entries', 'tasks', 'habits', 'habitChecks', 'personalGoals'];
          const snapshots = await Promise.all(types.map((type) => firestore.getDocsFromServer(collection(type))));
          return Object.fromEntries(types.map((type, index) =>
            [type, values(snapshots[index])]));
        },
      };
    },
  };
}
