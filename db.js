import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, collection, doc, getDocs, addDoc, updateDoc, deleteDoc, writeBatch, where, query } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { FIREBASE_CONFIG } from './config.js';

const fb = initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(fb);
const fdb = getFirestore(fb);

export const uid = () => (auth.currentUser ? auth.currentUser.uid : null);

const SORTS = {
  accounts: 'created_at',
  investments: 'created_at',
  recurring: 'created_at',
  valuations: 'recorded_on',
  transactions: 'occurred_on',
  hw_categories: 'name',
  snapshots: 'taken_on',
};

export async function dbList(table) {
  const u = uid();
  if (!u) return [];
  const snap = await getDocs(query(collection(fdb, table), where('userId', '==', u)));
  const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const by = SORTS[table];
  if (by) rows.sort((a, b) => String(a[by] ?? '').localeCompare(String(b[by] ?? '')));
  return rows;
}

export async function dbInsert(table, row) {
  const ref = await addDoc(collection(fdb, table), { ...row, userId: uid() });
  return { id: ref.id, ...row };
}

export async function dbUpdate(table, id, patch) {
  await updateDoc(doc(fdb, table, id), patch);
}

export async function dbDelete(table, id) {
  await deleteDoc(doc(fdb, table, id));
}

export const dbNewId = table => doc(collection(fdb, table)).id;

// Each row is stored under its own `id`.
export async function dbBulkSet(table, rows) {
  const u = uid();
  if (!u) throw new Error('You are signed out.');
  for (let i = 0; i < rows.length; i += 480) {
    const b = writeBatch(fdb);
    rows.slice(i, i + 480).forEach(({ id, ...data }) => b.set(doc(fdb, table, id), { ...data, userId: u }));
    await b.commit();
  }
}

export async function dbBulkDelete(table, ids) {
  for (let i = 0; i < ids.length; i += 480) {
    const b = writeBatch(fdb);
    ids.slice(i, i + 480).forEach(id => b.delete(doc(fdb, table, id)));
    await b.commit();
  }
}

// Writes everything or nothing. ops: [{ op: 'set' | 'update' | 'delete', table, id, data }], at most 500.
export async function dbCommit(ops) {
  const u = uid();
  if (!u) throw new Error('You are signed out.');
  const b = writeBatch(fdb);
  ops.forEach(({ op, table, id, data }) => {
    const ref = doc(fdb, table, id);
    if (op === 'set') b.set(ref, { ...data, userId: u });
    else if (op === 'update') b.update(ref, data);
    else b.delete(ref);
  });
  await b.commit();
}
