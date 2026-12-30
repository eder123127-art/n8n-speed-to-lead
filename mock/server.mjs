// Local demo backend for the Speed-to-Lead n8n demo.
//
// It serves the demo screen (public/index.html) and plays three outside services
// so the whole flow runs on one machine:
//   /mock/sms            -> the SMS provider (Twilio in production)
//   /mock/crm/contacts   -> the CRM (Jobber, Housecall Pro, ServiceTitan... in production)
//   /mock/owner          -> the business owner's phone alerts
// The screen talks to /api/*, which forwards to the n8n webhooks, the same way a
// website form, a Twilio call-status callback and a Twilio inbound-SMS webhook would.
//
// No dependencies: node server.mjs   (env: PORT=5680, N8N_URL=http://localhost:5678)

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const PORT = Number(process.env.PORT || 5680);
const N8N = (process.env.N8N_URL || 'http://localhost:5678').replace(/\/$/, '');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUSINESS_NUMBER = '+17045550100';

const HOST = process.env.HOST || '127.0.0.1';

const clients = new Set();
const contacts = new Map(); // key: digits-only phone
const started = new Map();  // phone -> ms when the lead or call came in (for the reply timer)
const pendingMs = new Map(); // phone -> reply time measured before the CRM record existed
let seq = 0;

const digits = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  return d.length === 10 ? '1' + d : d;
};
const sid = (prefix) => prefix + randomBytes(8).toString('hex');

function emit(type, data = {}) {
  const line = `data: ${JSON.stringify({ type, t: Date.now(), ...data })}\n\n`;
  for (const res of clients) res.write(line);
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  const type = req.headers['content-type'] || '';
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  try { return JSON.parse(raw); } catch { return {}; }
}

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

async function toN8n(hook, payload) {
  try {
    const r = await fetch(`${N8N}/webhook/${hook}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!r.ok) emit('step', { wf: 'n8n', text: `Webhook ${hook} answered ${r.status}`, level: 'warn' });
    return { status: r.status, data };
  } catch (err) {
    emit('step', { wf: 'n8n', text: `n8n is not reachable at ${N8N}`, level: 'warn' });
    return { status: 502, data: { error: String(err.message || err) } };
  }
}

function upsertContact(input) {
  const key = digits(input.phone);
  if (!key) return null;
  const now = Date.now();
  const prev = contacts.get(key);
  const contact = prev
    ? { ...prev }
    : { id: 'c' + (++seq), phone: key, createdAt: now, history: [] };
  for (const [k, v] of Object.entries(input)) {
    if (k === 'phone' || k === 'wf' || k === 'event') continue;
    if (v !== undefined && v !== null && v !== '') contact[k] = v;
  }
  contact.updatedAt = now;
  if (contact.firstReplyMs == null && pendingMs.has(key)) {
    contact.firstReplyMs = pendingMs.get(key);
    pendingMs.delete(key);
  }
  if (input.event) contact.history = [...contact.history, { t: now, text: input.event }];
  contacts.set(key, contact);
  return contact;
}

const routes = {
  // ---- screen -> n8n -------------------------------------------------------
  'POST /api/lead': async (req, res) => {
    const b = await readBody(req);
    const phone = digits(b.phone);
    started.set(phone, Date.now());
    emit('lead', { phone, name: b.name, service: b.service });
    emit('step', { wf: 'Website', text: `Form submitted by ${b.name || 'a visitor'}` });
    const out = await toN8n('new-lead', { ...b, phone, source: 'Website form', submittedAt: new Date().toISOString() });
    send(res, out.status, out.data);
  },
  'POST /api/missed-call': async (req, res) => {
    const b = await readBody(req);
    const phone = digits(b.from);
    started.set(phone, Date.now());
    emit('call', { phone, status: 'no-answer' });
    emit('step', { wf: 'Phone line', text: `Call from +${phone} rang out, nobody answered` });
    const out = await toN8n('missed-call', {
      CallSid: sid('CA'), From: '+' + phone, To: BUSINESS_NUMBER,
      CallStatus: 'no-answer', Direction: 'inbound',
    });
    send(res, out.status, out.data);
  },
  'POST /api/reply': async (req, res) => {
    const b = await readBody(req);
    const phone = digits(b.from);
    emit('sms', { dir: 'in', phone, body: b.body });
    const out = await toN8n('sms-inbound', {
      MessageSid: sid('SM'), From: '+' + phone, To: BUSINESS_NUMBER, Body: b.body,
    });
    send(res, out.status, out.data);
  },
  'POST /api/reset': async (req, res) => {
    contacts.clear(); started.clear(); pendingMs.clear(); seq = 0;
    emit('reset');
    send(res, 200, { ok: true });
  },
  'GET /api/state': async (req, res) => {
    send(res, 200, { contacts: [...contacts.values()] });
  },

  // ---- n8n -> pretend outside services -------------------------------------
  'POST /mock/sms': async (req, res) => {
    const b = await readBody(req);
    const phone = digits(b.to);
    const t0 = started.get(phone);
    const ms = t0 ? Date.now() - t0 : null;
    if (t0) started.delete(phone);
    emit('sms', { dir: 'out', phone, body: b.body, ms });
    emit('step', { wf: b.wf || 'n8n', text: `SMS sent to +${phone}` + (ms != null ? ` (${(ms / 1000).toFixed(1)} s after the lead)` : '') });
    const c = contacts.get(phone);
    if (ms != null) {
      if (!c) pendingMs.set(phone, ms);
      else if (c.firstReplyMs == null) {
        c.firstReplyMs = ms;
        emit('crm', { contact: c });
      }
    }
    send(res, 200, { sid: sid('SM'), status: 'queued', to: '+' + phone });
  },
  'POST /mock/crm/contacts': async (req, res) => {
    const b = await readBody(req);
    const contact = upsertContact(b);
    if (!contact) return send(res, 400, { error: 'phone is required' });
    emit('crm', { contact });
    emit('step', { wf: b.wf || 'n8n', text: `CRM: ${contact.name || '+' + contact.phone} -> ${contact.stage || 'updated'}` });
    send(res, 200, contact);
  },
  'GET /mock/crm/contacts': async (req, res, url) => {
    const c = contacts.get(digits(url.searchParams.get('phone')));
    send(res, 200, c ? { found: true, ...c } : { found: false });
  },
  'POST /mock/owner': async (req, res) => {
    const b = await readBody(req);
    emit('owner', { text: b.text });
    emit('step', { wf: b.wf || 'n8n', text: 'Owner alerted on their phone' });
    send(res, 200, { ok: true });
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'hello', contacts: [...contacts.values()] })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await readFile(path.join(HERE, 'public', 'index.html'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(html);
    }
    const handler = routes[`${req.method} ${url.pathname}`];
    if (handler) return await handler(req, res, url);
    send(res, 404, { error: 'not found' });
  } catch (err) {
    send(res, 500, { error: String(err.message || err) });
  }
});

// Keep the event streams alive through proxies and idle timeouts.
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15000).unref();

server.listen(PORT, HOST, () => {
  console.log(`Demo screen:  http://localhost:${PORT}`);
  console.log(`n8n webhooks: ${N8N}/webhook/{new-lead, missed-call, sms-inbound}`);
});
