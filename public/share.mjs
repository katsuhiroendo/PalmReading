// てのひら日和 ― 鑑定結果の保存（URL・QR）と、この端末の鑑定記録（IndexedDB・最大20人）
//  URL 形式: #r=1.<利き手R/L/B><テーマ0-4><誕生日YYYYMMDD>.<生まれ持った手>.<利き手の手|0>.<問い×答え 6桁>.<年月>[.<名前 base64url>]
//  写真そのものは保存しません。保存するのは線の形（5点）と見え方の値だけです。
import { POOLS, THEMES } from './data.mjs';
import { resolveAnswer } from './engine.mjs';

const SLOTS = ['q1', 'q2', 'q3'];

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encode({ profile, innateCode, acquiredCode, answers, date }) {
  const dom = ['R', 'L', 'B'].includes(profile.dominant) ? profile.dominant : 'R';
  const th = Math.max(0, THEMES.findIndex((t) => t.id === profile.theme));
  const bd = /^\d{4}-\d{2}-\d{2}$/.test(profile.birthday || '') ? profile.birthday.replace(/-/g, '') : '';
  const ans = SLOTS.map((k) => {
    const r = resolveAnswer(k, answers[k]);
    return r ? `${POOLS[k].indexOf(r.question)}${r.question.options.indexOf(r.option)}` : '--';
  }).join('');
  const ym = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;
  const parts = ['1', dom + th + bd, innateCode, acquiredCode || '0', ans, ym];
  if (profile.name) parts.push(b64urlEncode(profile.name));
  return 'r=' + parts.join('.');
}

export function decode(hash) {
  try {
    const s = String(hash || '').replace(/^#/, '');
    if (!s.startsWith('r=')) return null;
    const parts = s.slice(2).split('.');
    if (parts[0] !== '1' || parts.length < 6) return null;
    const [, prof, innateCode, acquiredCode, ans, ym, nm] = parts;
    const dominant = prof[0];
    if (!['R', 'L', 'B'].includes(dominant)) return null;
    const theme = THEMES[Number(prof[1])]?.id || 'any';
    const bd = prof.slice(2);
    const birthday = /^\d{8}$/.test(bd) ? `${bd.slice(0, 4)}-${bd.slice(4, 6)}-${bd.slice(6, 8)}` : '';
    const answers = {};
    SLOTS.forEach((k, i) => {
      const qi = ans[i * 2], oi = ans[i * 2 + 1];
      if (qi === '-' || qi == null) return;
      const q = POOLS[k][Number(qi)], o = q && q.options[Number(oi)];
      if (o) answers[k] = `${q.id}.${o.id}`;
    });
    if (!/^\d{6}$/.test(ym)) return null;
    const date = new Date(Number(ym.slice(0, 4)), Number(ym.slice(4)) - 1, 15);
    return {
      profile: { dominant, theme, birthday, name: nm ? b64urlDecode(nm) : '' },
      innateCode, acquiredCode: acquiredCode === '0' ? null : acquiredCode, answers, date,
    };
  } catch (e) {
    return null;
  }
}

export function urlFor(hash) {
  return `${location.origin}${location.pathname}#${hash}`;
}

// ---------- 鑑定記録（IndexedDB） ----------
export const MAX_PEOPLE = 20;
const MAX_READINGS = 10;
const DB_NAME = 'tenohira-biyori', STORE = 'people';

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) { reject(new Error('この端末では記録を保存できません')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; });
    t.oncomplete = () => { db.close(); resolve(result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function listPeople() {
  try {
    const all = await tx('readonly', (s) => reqP(s.getAll()));
    return all.sort((a, b) => b.updated - a.updated);
  } catch (e) {
    return [];
  }
}

/** 鑑定を保存。同じ名前の人には追記し、新しい人は最大20人まで。返り値 { ok, reason } */
export async function saveReading({ name, hash, summary }) {
  const people = await listPeople();
  const key = (name || '').trim();
  const now = Date.now();
  let person = key ? people.find((p) => p.name === key) : null;
  if (!person && people.length >= MAX_PEOPLE) return { ok: false, reason: 'full' };
  if (person && person.readings.some((r) => r.h === hash)) return { ok: true, person };
  if (!person) person = { id: `p${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: key, created: now, readings: [] };
  person.readings = [{ h: hash, t: now, ...summary }, ...person.readings].slice(0, MAX_READINGS);
  person.updated = now;
  await tx('readwrite', (s) => reqP(s.put(person)));
  return { ok: true, person };
}

export async function removePerson(id) {
  await tx('readwrite', (s) => reqP(s.delete(id)));
}

export async function exportPeople() {
  return JSON.stringify({ app: 'tenohira-biyori', version: 1, people: await listPeople() }, null, 2);
}

export async function importPeople(text) {
  const data = JSON.parse(text);
  if (data.app !== 'tenohira-biyori' || !Array.isArray(data.people)) throw new Error('てのひら日和の記録ファイルではありません');
  const existing = await listPeople();
  let added = 0;
  for (const p of data.people) {
    if (!p || !p.id || !Array.isArray(p.readings)) continue;
    const already = existing.find((e) => e.id === p.id);
    if (!already && existing.length + added >= MAX_PEOPLE) break;
    await tx('readwrite', (s) => reqP(s.put(p)));
    if (!already) added++;
  }
  return added;
}
