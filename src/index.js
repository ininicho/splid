import appPage from './app.html';
import loginPage from './login.html';
import { split, debts } from './money.js';

const SESSION_SECONDS = 90 * 24 * 3600;
const MAX_CENTS = 10_000_000; // $100,000
const enc = new TextEncoder();

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
const fail = (error, status = 400) => json({ error }, status);
const page = (html) => new Response(html, { headers: {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
} });

async function sign(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function same(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

// Cookie is "expiry.signature", keyed by the access code: changing the code logs everyone out.
async function authed(request, env) {
  const m = /(?:^|; )session=(\d+)\.([0-9a-f]{64})/.exec(request.headers.get('Cookie') ?? '');
  return !!m && Number(m[1]) > Date.now() && same(m[2], await sign(env.ACCESS_CODE, m[1]));
}

const cookie = (value, maxAge) =>
  `session=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;

async function login(request, env, body) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  if (!(await env.LOGIN_LIMIT.limit({ key: ip })).success) return fail('Too many tries. Wait a minute.', 429);
  if (typeof body.code !== 'string' || !(await same(body.code, env.ACCESS_CODE))) return fail('Wrong code', 401);
  const expiry = String(Date.now() + SESSION_SECONDS * 1000);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(`${expiry}.${await sign(env.ACCESS_CODE, expiry)}`, SESSION_SECONDS) });
}

async function state(db) {
  const [members, entries, shares] = await db.batch([
    db.prepare('SELECT id, name FROM members ORDER BY id'),
    db.prepare('SELECT id, kind, description, paid_by, created_at FROM entries ORDER BY created_at DESC, rowid DESC'),
    db.prepare('SELECT entry_id, member_id, cents FROM shares'),
  ]);
  const byId = new Map(entries.results.map((e) => [e.id, { ...e, shares: [] }]));
  const rows = shares.results.map((s) => {
    const entry = byId.get(s.entry_id);
    entry.shares.push({ member: s.member_id, cents: s.cents });
    return { payer: entry.paid_by, member: s.member_id, cents: s.cents };
  });
  return json({ members: members.results, entries: [...byId.values()], debts: debts(rows) });
}

async function addMember(db, { name }) {
  name = typeof name === 'string' ? name.trim() : '';
  if (!name || name.length > 30) return fail('Name must be 1 to 30 characters');
  const res = await db.prepare('INSERT OR IGNORE INTO members (name) VALUES (?)').bind(name).run();
  return res.meta.changes ? json({ ok: true }) : fail('That name already exists', 409);
}

const isUuid = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v);
const isCents = (v) => Number.isInteger(v) && v > 0 && v <= MAX_CENTS;

async function memberIds(db) {
  const { results } = await db.prepare('SELECT id FROM members').all();
  return new Set(results.map((m) => m.id));
}

async function addExpense(db, { id, description, amount, paidBy, sharedWith }) {
  description = typeof description === 'string' ? description.trim() : '';
  const known = await memberIds(db);
  const people = Array.isArray(sharedWith) ? [...new Set(sharedWith)] : [];
  if (!isUuid(id)) return fail('Bad id');
  if (!description || description.length > 100) return fail('Description must be 1 to 100 characters');
  if (!isCents(amount)) return fail('Amount must be between $0.01 and $100,000');
  if (!known.has(paidBy) || !people.length || !people.every((p) => known.has(p))) return fail('Unknown person');
  if (people.every((p) => p === paidBy)) return fail('Share it with at least one other person');
  try {
    // batch() is one transaction: the expense and its shares are saved together or not at all.
    await db.batch([
      db.prepare("INSERT INTO entries (id, kind, description, paid_by) VALUES (?, 'expense', ?, ?)").bind(id, description, paidBy),
      ...split(amount, people).map(([member, cents]) =>
        db.prepare('INSERT INTO shares (entry_id, member_id, cents) VALUES (?, ?, ?)').bind(id, member, cents)),
    ]);
  } catch (e) {
    if (!String(e).includes('UNIQUE')) throw e;
    // Same id again: the first submit was saved, and this one may differ from it.
    return json({ ok: true, duplicate: true });
  }
  return json({ ok: true });
}

async function settle(db, { id, from, to, amount, last }) {
  const known = await memberIds(db);
  if (!isUuid(id) || !isUuid(last) || !isCents(amount) || from === to || !known.has(from) || !known.has(to)) return fail('Bad payment');
  // `last` is the newest entry the payer saw: if anything was added since, the transfers may have changed.
  // The checks and the insert are one statement, so two taps cannot record the same payment twice.
  const [inserted] = await db.batch([
    db.prepare(`
      INSERT INTO entries (id, kind, description, paid_by)
      SELECT ?1, 'payment', 'Payment', ?2
      WHERE ?5 = (SELECT id FROM entries ORDER BY created_at DESC, rowid DESC LIMIT 1)
        AND ?4 <= (
          SELECT MIN(
            SUM(((s.member_id = ?2) - (e.paid_by = ?2)) * s.cents), -- what the payer owes in total
            SUM(((e.paid_by = ?3) - (s.member_id = ?3)) * s.cents)) -- what the receiver is owed in total
          FROM shares s JOIN entries e ON e.id = s.entry_id)`).bind(id, from, to, amount, last),
    db.prepare('INSERT INTO shares (entry_id, member_id, cents) SELECT ?1, ?2, ?3 WHERE changes() = 1').bind(id, to, amount),
  ]);
  return inserted.meta.changes ? json({ ok: true }) : fail('Balance changed. Check it and try again.', 409);
}

export default {
  async fetch(request, env) {
    if (!env.ACCESS_CODE) return fail('ACCESS_CODE secret is not set', 500);
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    // Blocks cross-site writes, including from other ininicho.com subdomains.
    if (method !== 'GET' && request.headers.get('Origin') !== url.origin) return fail('Bad origin', 403);
    const body = method === 'POST' ? (await request.json().catch(() => null)) ?? {} : {};

    if (method === 'POST' && pathname === '/login') return login(request, env, body);
    const ok = await authed(request, env);
    if (method === 'GET' && pathname === '/') return page(ok ? appPage : loginPage);
    if (!ok) return fail('Not signed in', 401);

    if (method === 'POST' && pathname === '/logout') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
    if (method === 'GET' && pathname === '/api/state') return state(env.DB);
    if (method === 'POST' && pathname === '/api/members') return addMember(env.DB, body);
    if (method === 'POST' && pathname === '/api/expenses') return addExpense(env.DB, body);
    if (method === 'POST' && pathname === '/api/settle') return settle(env.DB, body);
    if (method === 'DELETE' && pathname.startsWith('/api/entries/')) {
      await env.DB.prepare('DELETE FROM entries WHERE id = ?').bind(pathname.slice('/api/entries/'.length)).run();
      return json({ ok: true });
    }
    return fail('Not found', 404);
  },
};
