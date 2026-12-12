// Firestore(users/{uid}/store)에서 할 일을 읽기만 하고 planner/snapshot.json을 씁니다.
// Firestore에는 아무것도 쓰지 않습니다. 형식은 플래너(index.html)의 buildSnapshot과 같습니다.
import fs from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PAST_DAYS = 14;
const tz = process.env.PLANNER_TZ || 'Asia/Seoul';
const uid = process.env.PLANNER_UID;
if (!uid || !process.env.FIREBASE_SERVICE_ACCOUNT) {
  // secret을 아직 넣지 않았으면 실패 알림이 가지 않도록 조용히 건너뜀
  console.log('PLANNER_UID / FIREBASE_SERVICE_ACCOUNT secret이 없어 건너뜁니다.'); process.exit(0);
}
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();

const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (k, n) => { const d = new Date(k + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const parse = v => { try { return JSON.parse(v); } catch { return null; } };
const pickTask = t => ({
  id: t.id, text: t.text, priority: t.priority || 'mid', status: t.status || 'todo',
  deadline: t.deadline || null, time: t.time || null, end: t.end || null,
  ...(t.doneAt ? { doneAt: t.doneAt } : {})
});

const snap = await db.collection('users').doc(uid).collection('store').get();
const allDays = {}; let backlog = [];
snap.forEach(d => {
  const { key, value } = d.data() || {};
  if (typeof key !== 'string' || typeof value !== 'string') return;
  if (key.startsWith('todo:day:')) allDays[key.slice(9)] = parse(value) || [];
  else if (key === 'todo:backlog') backlog = parse(value) || [];
});

const from = addDays(today, -PAST_DAYS);
const days = {}, carryover = [];
Object.keys(allDays).sort().forEach(dk => {
  const list = Array.isArray(allDays[dk]) ? allDays[dk] : [];
  if (dk >= from) { if (list.length) days[dk] = list.map(pickTask); }
  else list.filter(t => t.status !== 'done').forEach(t => carryover.push({ date: dk, ...pickTask(t) }));
});
const out = {
  app: 'todo-planner', kind: 'snapshot', version: 1, today, timezone: tz,
  window: { from, note: `${from} 이후 날짜는 전체, 그 이전은 완료되지 않은 항목만 carryover에 포함` },
  days, carryover,
  backlog: (Array.isArray(backlog) ? backlog : []).map(b => ({ id: b.id, text: b.text, priority: b.priority || 'mid', deadline: b.deadline || null }))
};

// 내용이 같으면 파일을 건드리지 않음 (generatedAt만 바뀌는 커밋 방지)
const path = 'planner/snapshot.json';
const prev = fs.existsSync(path) ? parse(fs.readFileSync(path, 'utf8')) : null;
const strip = o => { if (!o) return null; const { generatedAt, generatedBy, ...rest } = o; return JSON.stringify(rest); };
if (strip(prev) === JSON.stringify(out)) { console.log('no change'); process.exit(0); }
fs.mkdirSync('planner', { recursive: true });
fs.writeFileSync(path, JSON.stringify({ ...out, generatedAt: new Date().toISOString(), generatedBy: 'actions' }, null, 2) + '\n');
console.log(`snapshot written: ${Object.keys(days).length} days, ${carryover.length} carryover, ${out.backlog.length} backlog`);
