const sdk = 'https://www.gstatic.com/firebasejs/13.4.0/';

export async function connect(config, onAccount, onError) {
  const [app, auth, firestore] = await Promise.all([
    import(sdk + 'firebase-app.js'),
    import(sdk + 'firebase-auth.js'),
    import(sdk + 'firebase-firestore.js'),
  ]);
  const instance = app.initializeApp(config);
  const session = auth.getAuth(instance);
  const db = firestore.getFirestore(instance);
  return {
    watchAccount: () => auth.onAuthStateChanged(session, onAccount, onError),
    signIn: () => auth.signInWithPopup(session, new auth.GoogleAuthProvider()),
    signOut: () => auth.signOut(session),
    forUser(uid) {
      const ref = (type, id) => firestore.doc(db, 'users', uid, type, id);
      const collection = (type) => firestore.collection(db, 'users', uid, type);
      const watch = (type, callback) => firestore.onSnapshot(collection(type),
        (snapshot) => callback(snapshot.docs.map((doc) => doc.data())), onError);

      return {
        watch,
        watchEntries(start, end, callback) {
          const query = firestore.query(collection('entries'),
            firestore.where('at', '>=', start), firestore.where('at', '<', end));
          return firestore.onSnapshot(query, { includeMetadataChanges: true },
            (snapshot) => callback(snapshot.docs.map((doc) => doc.data()), snapshot.metadata), onError);
        },
        watchValue(id, callback) {
          return firestore.onSnapshot(ref('settings', id), (snapshot) => callback(snapshot.data()?.value), onError);
        },
        put: (type, item) => firestore.setDoc(ref(type, item.id), item),
        remove: (type, id) => firestore.deleteDoc(ref(type, id)),
        goals: (value) => firestore.setDoc(ref('settings', 'goals'), { value }),
        async copyMissing(logs) {
          let count = 0;
          for (let start = 0; start < logs.length; start += 50) {
            const batch = logs.slice(start, start + 50);
            count += await firestore.runTransaction(db, async (transaction) => {
              const documents = batch.map(({ type, item }) => ref(type, item.id));
              const existing = await Promise.all(documents.map((document) => transaction.get(document)));
              let copied = 0;
              existing.forEach((snapshot, index) => {
                if (snapshot.exists()) return;
                transaction.set(documents[index], batch[index].item);
                copied += 1;
              });
              return copied;
            });
          }
          return count;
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
          const [entries, tasks] = await Promise.all([
            firestore.getDocs(collection('entries')),
            firestore.getDocs(collection('tasks')),
          ]);
          return { entries: entries.docs.map((doc) => doc.data()), tasks: tasks.docs.map((doc) => doc.data()) };
        },
      };
    },
  };
}
