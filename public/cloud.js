const sdk = 'https://www.gstatic.com/firebasejs/13.4.0/';

export async function connect(config) {
  const [app, auth, firestore] = await Promise.all([
    import(sdk + 'firebase-app.js'),
    import(sdk + 'firebase-auth.js'),
    import(sdk + 'firebase-firestore.js'),
  ]);
  const instance = app.initializeApp(config);
  const session = auth.getAuth(instance);
  const agent = globalThis.navigator?.userAgent ?? '';
  const useLongPolling = /AppleWebKit/.test(agent) && /Safari/.test(agent)
    && !/Chrome|Chromium|Edg|OPR|Android/.test(agent);
  const db = firestore.initializeFirestore(instance, {
    localCache: firestore.persistentLocalCache({ tabManager: firestore.persistentMultipleTabManager() }),
    // Safari can leave a buffered Firestore stream open without delivering snapshots.
    ...(useLongPolling ? { experimentalForceLongPolling: true } : {}),
  });
  return {
    async browserId() {
      await session.authStateReady();
      if (session.currentUser && !session.currentUser.isAnonymous) await auth.signOut(session);
      const user = session.currentUser ?? (await auth.signInAnonymously(session)).user;
      return user.uid;
    },
    async reconnect() {
      await firestore.disableNetwork(db);
      await firestore.enableNetwork(db);
    },
    watchApproval(uid, callback, onError) {
      return firestore.onSnapshot(firestore.doc(db, 'syncDevices', uid), { includeMetadataChanges: true },
        (snapshot) => callback(snapshot.data()?.workspace, snapshot.metadata), onError);
    },
    forWorkspace(workspace, onError) {
      const root = ['users', workspace];
      const ref = (type, id) => firestore.doc(db, ...root, type, id);
      const collection = (type) => firestore.collection(db, ...root, type);
      const goals = ref('settings', 'goals');
      const watch = (type, callback, onWatchError = onError) => firestore.onSnapshot(collection(type),
        (snapshot) => callback(snapshot.docs.map((doc) => doc.data())), onWatchError);

      const client = {
        watch,
        watchEntries(start, end, callback, onWatchError = onError) {
          const query = firestore.query(collection('entries'),
            firestore.where('at', '>=', start), firestore.where('at', '<', end));
          return firestore.onSnapshot(query, { includeMetadataChanges: true },
            (snapshot) => callback(snapshot.docs.map((doc) => doc.data()), snapshot.metadata), onWatchError);
        },
        watchValue(id, callback) {
          return firestore.onSnapshot(ref('settings', id), (snapshot) => callback(snapshot.data()?.value), onError);
        },
        put: (type, item) => firestore.setDoc(ref(type, item.id), item),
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

          // Each check-in delete can use one rules lookup for the browser's approval.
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
        goals: (value) => firestore.setDoc(goals, { value }, { merge: true }),
        async copyLocalTimer(value) {
          const timer = ref('settings', 'timer');
          await firestore.runTransaction(db, async (transaction) => {
            if (!(await transaction.get(timer)).exists()) transaction.set(timer, { value });
          });
        },
        async copyMissing(logs, legacyMerge = false) {
          const type = logs[0]?.type;
          const batchSize = type === 'habits' || type === 'habitChecks' ? 10 : 20;
          for (let start = 0; start < logs.length; start += batchSize) {
            const batch = logs.slice(start, start + batchSize);
            await firestore.runTransaction(db, async (transaction) => {
              if (legacyMerge && (await transaction.get(goals)).data()?.rajiMerged) return;
              const documents = batch.map(({ type, item }) => ref(type, item.id));
              const existing = await Promise.all(documents.map((document) => transaction.get(document)));
              const deleted = type === 'habits' || type === 'habitChecks' ? await Promise.all(batch.map(({ item }) =>
                transaction.get(ref('habitDeletions', type === 'habits' ? item.id : item.habitId)))) : [];
              const parents = type === 'habitChecks' ? await Promise.all(batch.map(({ item }) =>
                transaction.get(ref('habits', item.habitId)))) : [];
              existing.forEach((snapshot, index) => {
                const { item } = batch[index];
                if (snapshot.exists() || deleted[index]?.exists()) return;
                if (type === 'habits' && item.deleting) return;
                if (type === 'habitChecks' && (!parents[index].exists() || parents[index].data().deleting)) return;
                transaction.set(documents[index], item);
              });
            });
          }
        },
        async mergeLegacyRaji() {
          const previous = await firestore.getDocFromServer(goals);
          if (previous.data()?.rajiMerged) return;
          const legacy = [...root, 'profiles', 'raji'];
          const types = ['entries', 'tasks', 'habits', 'habitChecks'];
          const [sources, oldGoals, oldTimer] = await Promise.all([
            Promise.all(types.map((type) => firestore.getDocsFromServer(firestore.collection(db, ...legacy, type)))),
            firestore.getDocFromServer(firestore.doc(db, ...legacy, 'settings', 'goals')),
            firestore.getDocFromServer(firestore.doc(db, ...legacy, 'settings', 'timer')),
          ]);
          for (const [index, type] of types.entries()) {
            const logs = sources[index].docs.map((snapshot) => ({ type, item: snapshot.data() }));
            await client.copyMissing(logs, true);
          }
          await firestore.runTransaction(db, async (transaction) => {
            const sharedGoals = (await transaction.get(goals)).data();
            if (sharedGoals?.rajiMerged) return;
            const timer = ref('settings', 'timer');
            const sharedTimer = await transaction.get(timer);
            const oldTimerValue = oldTimer.data()?.value;
            const oldGoalsValue = oldGoals.data()?.value;
            const merged = { rajiMerged: true };
            if (sharedGoals?.value === undefined && oldGoalsValue) merged.value = oldGoalsValue;
            if (!sharedTimer.exists() && oldTimerValue) transaction.set(timer, { value: oldTimerValue });
            transaction.set(goals, merged, { merge: true });
          });
        },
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
          const types = ['entries', 'tasks', 'habits', 'habitChecks'];
          const snapshots = await Promise.all(types.map((type) => firestore.getDocs(collection(type))
            .catch((error) => {
              if (error.code === 'permission-denied' && (type === 'habits' || type === 'habitChecks')) return null;
              throw error;
            })));
          return Object.fromEntries(types.map((type, index) =>
            [type, snapshots[index]?.docs.map((doc) => doc.data()) ?? []]));
        },
      };
      return client;
    },
  };
}
