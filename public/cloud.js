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
          return firestore.onSnapshot(query, (snapshot) => callback(snapshot.docs.map((doc) => doc.data())), onError);
        },
        watchValue(id, callback) {
          return firestore.onSnapshot(ref('settings', id), (snapshot) => callback(snapshot.data()?.value), onError);
        },
        put: (type, item) => firestore.setDoc(ref(type, item.id), item),
        remove: (type, id) => firestore.deleteDoc(ref(type, id)),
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
