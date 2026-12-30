// Records the Speed-to-Lead demo as crisp JPEG frames (Chrome screencast), real time.
//   node tools/record.mjs <outDir>
// Then build the mp4 from <outDir>/frames/list.txt with ffmpeg (see build step in README).
// Needs: n8n on :5678 with the 3 workflows published, mock/server.mjs on :5680, .env.local.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(process.argv[2] || 'video');
const FR = path.join(OUT, 'frames');
rmSync(FR, { recursive: true, force: true });
mkdirSync(FR, { recursive: true });
const env = Object.fromEntries(readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
  .split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
  .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

const N8N = 'http://localhost:5678';
const DEMO = 'http://localhost:5680';
const W = 1600, H = 900;
const marks = [];
const mark = (name) => { marks.push({ name, t: Date.now() / 1000 }); console.log(name); };

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, timezoneId: 'America/New_York', locale: 'en-US', colorScheme: 'light' });

// Fake mouse cursor, so clicks are visible in the video.
await ctx.addInitScript(() => {
  const mk = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div');
    c.id = '__cur';
    c.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px)';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" style="transition:transform .12s;transform-origin:3px 2px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))"><path d="M3 2l7.2 19 2.7-7.6L21 10.6z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.transform = `translate(${e.clientX - 3}px, ${e.clientY - 2}px)`; }, true);
    addEventListener('mousedown', () => { c.firstChild.style.transform = 'scale(.82)'; }, true);
    addEventListener('mouseup', () => { c.firstChild.style.transform = ''; }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mk); else mk();
});

// ---------- warm-up (not recorded): log in, cache n8n, dismiss its checklist ----------
{
  const wp = await ctx.newPage();
  let r = await wp.request.post(`${N8N}/rest/login`, { data: { emailOrLdapLoginId: env.N8N_DEMO_EMAIL, password: env.N8N_DEMO_PASSWORD } });
  if (!r.ok()) r = await wp.request.post(`${N8N}/rest/login`, { data: { email: env.N8N_DEMO_EMAIL, password: env.N8N_DEMO_PASSWORD } });
  if (!r.ok()) throw new Error('n8n login failed: ' + r.status());
  for (const id of ['stlSpeedToLead01', 'stlMissedCall002', 'stlTwoWaySms0003']) {
    await wp.goto(`${N8N}/workflow/${id}`, { waitUntil: 'domcontentloaded' });
    await wp.waitForTimeout(6000);
    const ignore = wp.getByText('Ignore for all workflows');
    if (await ignore.isVisible().catch(() => false)) { await ignore.click(); await wp.waitForTimeout(800); }
  }
  await wp.goto(`${N8N}/home/executions`, { waitUntil: 'domcontentloaded' });
  await wp.waitForTimeout(3000);
  await wp.goto(DEMO, { waitUntil: 'load' });
  await wp.waitForTimeout(1000);
  await wp.close();
}
await fetch(`${DEMO}/api/reset`, { method: 'POST' });

// ---------- recording ----------
const page = await ctx.newPage();
await page.goto(DEMO, { waitUntil: 'load' });
await page.addStyleTag({ content: '#caption{top:12px;bottom:auto;max-width:860px;padding:12px 24px;font-size:21px}' });
await page.evaluate(() => document.querySelectorAll('input,textarea').forEach((e) => { e.spellcheck = false; }));

const frames = [];
const cdp = await ctx.newCDPSession(page);
cdp.on('Page.screencastFrame', async (f) => {
  const file = `f${String(frames.length).padStart(6, '0')}.jpg`;
  writeFileSync(path.join(FR, file), Buffer.from(f.data, 'base64'));
  frames.push({ file, ts: f.metadata.timestamp ?? Date.now() / 1000 });
  try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
});
const cast = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 93, maxWidth: W, maxHeight: H, everyNthFrame: 1 })
  .catch((e) => { if (!/already active/i.test(e.message)) throw e; });

const sleep = (ms) => page.waitForTimeout(ms);
async function cap(text, sub) {
  await page.evaluate(([text, sub]) => {
    if (window.caption) return window.caption(text, sub);
    let el = document.getElementById('__cap');
    if (!el) {
      el = document.createElement('div');
      el.id = '__cap';
      el.style.cssText = 'position:fixed;left:50%;top:12px;transform:translate(-50%,-14px);opacity:0;pointer-events:none;max-width:900px;padding:12px 24px;border-radius:16px;text-align:center;background:rgba(6,10,18,.9);border:1px solid rgba(52,211,153,.4);box-shadow:0 20px 60px rgba(0,0,0,.45);color:#f3f6fb;font:600 21px/1.35 Inter,system-ui,sans-serif;letter-spacing:-.01em;transition:opacity .35s,transform .35s;z-index:2147483646';
      document.documentElement.appendChild(el);
    }
    if (!text) { el.style.opacity = 0; el.style.transform = 'translate(-50%,-14px)'; return; }
    el.innerHTML = '';
    el.append(text);
    if (sub) { const s = document.createElement('small'); s.style.cssText = 'display:block;font:500 14px Inter,system-ui,sans-serif;color:#9fb0c3;margin-top:4px'; s.textContent = sub; el.append(s); }
    el.style.opacity = 1; el.style.transform = 'translate(-50%,0)';
  }, [text, sub || '']);
}
async function card(title, lines, show = true, instant = false) {
  await page.evaluate(([title, lines, show, instant]) => {
    let el = document.getElementById('__card');
    if (!show) { if (el) { el.style.opacity = 0; el.style.pointerEvents = 'none'; setTimeout(() => el.remove(), 700); } return; }
    if (!el) {
      el = document.createElement('div');
      el.id = '__card';
      el.style.cssText = 'position:fixed;inset:0;z-index:2147483645;display:grid;place-items:center;background:radial-gradient(1200px 600px at 30% 20%,#123a2c 0%,#07130f 55%,#040a08 100%);color:#eef7f2;opacity:0;transition:opacity .6s;font-family:Inter,system-ui,sans-serif';
      document.documentElement.appendChild(el);
    }
    el.innerHTML = `<div style="max-width:1100px;padding:0 60px;text-align:left"><div style="font:600 15px/1 'JetBrains Mono',monospace;letter-spacing:.14em;text-transform:uppercase;color:#5fe3a9;margin-bottom:22px">n8n automation demo</div><div style="font:700 64px/1.05 Inter,system-ui,sans-serif;letter-spacing:-.03em">${title}</div>${lines.map((l, i) => `<div style="margin-top:${i ? 10 : 26}px;font:500 ${i ? 21 : 25}px/1.4 Inter,system-ui,sans-serif;color:${i ? '#9fbdb0' : '#d7ebe2'}">${l}</div>`).join('')}</div>`;
    if (instant) { el.style.transition = 'none'; el.style.opacity = 1; requestAnimationFrame(() => { el.style.transition = 'opacity .6s'; }); }
    else requestAnimationFrame(() => { el.style.opacity = 1; });
  }, [title, lines, show, instant]);
}
async function glide(loc, steps = 26) {
  const b = await loc.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
  await sleep(220);
}
async function click(loc) { await glide(loc); await page.mouse.down(); await sleep(90); await page.mouse.up(); }
async function typeInto(loc, text, delay = 55) { await click(loc); await page.keyboard.type(text, { delay }); }
const outMsg = (text) => page.locator('#msgs .b.out', { hasText: text }).last();

await page.mouse.move(W / 2, H / 2);

// Intro
await card('Speed-to-Lead, built in n8n', [
  'Website form, missed calls and two-way SMS booking for a home-service business.',
  'Recorded in real time. Demo business and fictional 555-01xx numbers; SMS and CRM simulated locally.',
], true, true);
await sleep(150);
await cast();
mark('intro');
await sleep(5200);
await card('', [], false);
await sleep(700);

// 1. Web lead
await cap('A homeowner asks for an estimate on the website', 'Northfield Air & Heat · demo business in Charlotte, NC');
mark('form');
await typeInto(page.locator('#f-name'), 'Dana Whitfield');
await typeInto(page.locator('#f-phone'), '(704) 555-0142', 45);
await typeInto(page.locator('#f-email'), 'dana@example.com', 35);
await glide(page.locator('#f-service'));
await page.selectOption('#f-service', 'AC repair');
await typeInto(page.locator('#f-msg'), 'AC is blowing warm air and the house is at 82°F.', 30);
await sleep(400);
await click(page.locator('#f-send'));
const tLead = Date.now();
await outMsg('Northfield Air & Heat').waitFor({ timeout: 15000 });
await cap('Texted back in under a second, with two real openings', 'n8n: form webhook → SMS → CRM → owner alert');
mark('lead-texted');
await sleep(9000);

// 2. Missed call
await cap('A call rings out while the crew is on a job', 'n8n texts the caller back right away');
mark('missed-call');
await click(page.locator('#miss'));
await outMsg('Sorry we missed your call').waitFor({ timeout: 15000 });
await sleep(7000);

await cap('The caller describes the problem by text', 'n8n reads the reply and offers two openings');
mark('caller-reply');
await typeInto(page.locator('#reply'), 'Hi, my furnace keeps shutting off', 45);
await page.keyboard.press('Enter');
await outMsg('We can come').waitFor({ timeout: 15000 });
await sleep(8000);

await cap('They reply “2” and they’re booked', 'CRM and owner updated, nobody typed anything');
mark('caller-book');
await typeInto(page.locator('#reply'), '2', 60);
await page.keyboard.press('Enter');
await page.locator('#msgs .b.out').filter({ hasText: /booked for/ }).last().waitFor({ timeout: 15000 });
await sleep(7500);

// 3. Follow-up for the silent web lead
await cap('Dana hasn’t replied, so one friendly follow-up goes out', '45 seconds in this demo; any delay you want in production');
mark('follow-up-wait');
await outMsg('Just checking in').waitFor({ timeout: Math.max(5000, 70000 - (Date.now() - tLead)) });
await sleep(5500);

await cap('Dana replies “1”: booked for tomorrow at 9 AM', 'Replies of STOP opt out automatically');
mark('dana-book');
await typeInto(page.locator('#reply'), '1', 60);
await page.keyboard.press('Enter');
await page.locator('#msgs .b.out').filter({ hasText: /booked for/ }).last().waitFor({ timeout: 15000 });
await sleep(1200);
await cap('');
await sleep(500);
await page.screenshot({ path: path.join(OUT, 'poster.png') });
await cap('Dana replies “1”: booked for tomorrow at 9 AM', 'Replies of STOP opt out automatically');
await sleep(6000);

// 4. Under the hood
for (const [id, title, sub, hold] of [
  ['stlSpeedToLead01', 'Under the hood: 1 · Speed-to-Lead', 'Form webhook → SMS in seconds → CRM → owner → one follow-up if no reply', 7500],
  ['stlMissedCall002', '2 · Missed-call text-back', 'Twilio call-status webhook → text the caller → CRM → owner alert', 6000],
  ['stlTwoWaySms0003', '3 · Two-way SMS: replies and booking', '“1” / “2” books, STOP opts out, anything else gets two openings', 6500],
]) {
  mark('cut-start');
  await page.goto(`${N8N}/workflow/${id}`, { waitUntil: 'domcontentloaded' });
  await cast();
  await page.locator('.vue-flow__node').first().waitFor({ timeout: 8000 }).catch(() => console.log('no vue-flow node seen'));
  await sleep(600);
  mark('cut-end');
  await sleep(300);
  await cap(title, sub);
  mark('n8n-' + id);
  await page.mouse.move(W * 0.8, H * 0.24, { steps: 20 });
  await sleep(hold);
}
mark('cut-start');
await page.goto(`${N8N}/home/executions`, { waitUntil: 'domcontentloaded' });
await cast();
await page.getByText('Success').first().waitFor({ timeout: 8000 }).catch(() => console.log('no Success seen'));
await sleep(500);
mark('cut-end');
await sleep(200);
await cap('Every run is logged in n8n', 'Live version: the client’s Twilio number and CRM (Jobber, Housecall Pro, ServiceTitan, HubSpot…)');
mark('executions');
await sleep(7000);

await cap('');
await card('Built by João Pedro Soares', [
  'n8n automations: speed-to-lead, missed-call text-back, SMS booking.',
  'White-label builds for agencies · async by email or Slack · Brazil (UTC−3)',
]);
mark('end');
await sleep(5500);
const endTs = Date.now() / 1000;
await cdp.send('Page.stopScreencast').catch(() => {});
await sleep(300);
await browser.close();

// ---------- frame list for ffmpeg (variable frame rate → real time) ----------
const t0 = marks.find((m) => m.name === 'intro').t - 0.15;
// cut the n8n page loads: from 0.15 s after each navigation to when the canvas is ready
const cuts = [];
marks.forEach((m, i) => { if (m.name === 'cut-start') { const e = marks.slice(i).find((x) => x.name === 'cut-end'); if (e) cuts.push([m.t + 0.15, e.t]); } });
const removed = (t) => cuts.reduce((acc, [a, b]) => acc + (t >= b ? b - a : t > a ? t - a : 0), 0);
const eff = (t) => t - removed(t);
const keep = frames.filter((f) => f.ts >= t0 && !cuts.some(([a, b]) => f.ts > a && f.ts < b));
let list = '';
keep.forEach((f, i) => {
  const next = i + 1 < keep.length ? keep[i + 1].ts : endTs;
  list += `file '${f.file}'\nduration ${Math.max(0.001, eff(next) - eff(f.ts)).toFixed(4)}\n`;
});
if (keep.length) list += `file '${keep[keep.length - 1].file}'\n`;
writeFileSync(path.join(FR, 'list.txt'), list);
writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify(marks.map((m) => ({ ...m, at: +(eff(m.t) - t0).toFixed(2) })), null, 2));
console.log(`frames: ${frames.length} kept: ${keep.length} length: ${(eff(endTs) - t0).toFixed(1)} s, cut ${removed(endTs).toFixed(1)} s`);
