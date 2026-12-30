"""Builds the three n8n workflow files of the Speed-to-Lead demo.

    python tools/build_workflows.py [mock_base_url]

The workflows call the local demo backend (mock/server.mjs) where a real build
would call Twilio, the client's CRM and an owner alert. Swap those HTTP nodes for
the Twilio node and the CRM's API when going live.
"""
import json
import sys
import uuid
from pathlib import Path

MOCK = (sys.argv[1] if len(sys.argv) > 1 else "http://host.docker.internal:5680").rstrip("/")
OUT = Path(__file__).resolve().parent.parent / "workflows"
NS = uuid.UUID("6f1c2d3e-4b5a-4c6d-8e7f-901a2b3c4d5e")


def uid(*parts):
    return str(uuid.uuid5(NS, "/".join(parts)))


def node(wf, name, ntype, version, pos, params, **extra):
    n = {
        "parameters": params,
        "id": uid(wf, name),
        "name": name,
        "type": ntype,
        "typeVersion": version,
        "position": list(pos),
    }
    n.update(extra)
    return n


def webhook(wf, name, path, pos, respond_with_node=False):
    params = {"httpMethod": "POST", "path": path, "options": {}}
    params["responseMode"] = "responseNode" if respond_with_node else "onReceived"
    return node(wf, name, "n8n-nodes-base.webhook", 2, pos, params, webhookId=uid(wf, name, "hook"))


def post(wf, name, path, pos, fields):
    return node(wf, name, "n8n-nodes-base.httpRequest", 4.2, pos, {
        "method": "POST",
        "url": f"{MOCK}{path}",
        "sendBody": True,
        "bodyParameters": {"parameters": [{"name": k, "value": v} for k, v in fields]},
        "options": {},
    })


def get(wf, name, path, pos, query):
    return node(wf, name, "n8n-nodes-base.httpRequest", 4.2, pos, {
        "url": f"{MOCK}{path}",
        "sendQuery": True,
        "queryParameters": {"parameters": [{"name": k, "value": v} for k, v in query]},
        "options": {},
    })


def code(wf, name, pos, js):
    return node(wf, name, "n8n-nodes-base.code", 2, pos, {"jsCode": js.strip() + "\n"})


def if_node(wf, name, pos, left, operator, right=None):
    cond = {"id": uid(wf, name, "cond"), "leftValue": left, "operator": operator}
    if right is not None:
        cond["rightValue"] = right
    return node(wf, name, "n8n-nodes-base.if", 2, pos, {
        "conditions": {
            "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"},
            "conditions": [cond],
            "combinator": "and",
        },
        "options": {},
    })


def note(wf, name, pos, text, width=460, height=300, color=7):
    return node(wf, name, "n8n-nodes-base.stickyNote", 1, pos,
                {"content": text, "width": width, "height": height, "color": color})


def chain(*names, branch=None):
    """Connections for a straight line of nodes. branch=(if_name, true_target) adds an IF's true exit."""
    con = {}
    for a, b in zip(names, names[1:]):
        con[a] = {"main": [[{"node": b, "type": "main", "index": 0}]]}
    return con


def connect(con, src, dst, output=0):
    outs = con.setdefault(src, {"main": []})["main"]
    while len(outs) <= output:
        outs.append([])
    outs[output] = [{"node": dst, "type": "main", "index": 0}]


def workflow(wid, name, nodes, connections):
    return {
        "id": wid,
        "name": name,
        "nodes": nodes,
        "connections": connections,
        "settings": {"executionOrder": "v1", "saveManualExecutions": True},
        "pinData": {},
        "active": False,
    }


OPENINGS_JS = r"""
// Two real openings in the business's time zone (Charlotte, NC). No Sundays.
const tz = 'America/New_York';
const DAY = 86400000;
const now = new Date();
const at = (k) => new Date(now.getTime() + k * DAY);
const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(now));
const isSunday = (k) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(at(k)) === 'Sun';
const nextOpen = (k) => { while (isSunday(k)) k++; return k; };
const label = (k) => k === 0 ? 'today' : k === 1 ? 'tomorrow'
  : new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(at(k));
function openings() {
  if (hour < 12 && !isSunday(0)) return { offer1: 'today at 3 PM', offer2: `${label(nextOpen(1))} at 9 AM` };
  const k = nextOpen(1);
  return { offer1: `${label(k)} at 9 AM`, offer2: `${label(k)} at 1 PM` };
}
const afterHours = hour < 8 || hour >= 18;
const cleanPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '1' + d : d; };
"""

# ---------------------------------------------------------------- 1. new web lead
W1 = "speed-to-lead"
P = "Prepare lead + 2 openings"
lead_js = OPENINGS_JS + r"""
const lead = $input.first().json.body || {};
const phone = cleanPhone(lead.phone);
const name = String(lead.name || '').trim() || 'there';
const first = name.split(/\s+/)[0];
const service = String(lead.service || 'your request');
const { offer1, offer2 } = openings();
const opener = afterHours
  ? "we're closed right now, but you're first in line."
  : /repair/i.test(service) ? "sorry you're dealing with that." : 'thanks for reaching out.';
const svc = /^[A-Z][a-z]/.test(service) ? service[0].toLowerCase() + service.slice(1) : service;  // keeps "AC repair"
const sms = `Hi ${first}! This is Sam at Northfield Air & Heat. Got your request for ${svc}, ${opener} `
  + `We can come ${offer1} or ${offer2} for a free estimate. Reply 1 or 2 to book. Reply STOP to opt out.`;
return [{ json: { phone, name, first, email: lead.email || '', service, message: lead.message || '', offer1, offer2, sms } }];
"""
ref = lambda field: f"={{{{ $('{P}').item.json.{field} }}}}"
w1_nodes = [
    note(W1, "About", (-40, 40),
         "## Speed-to-Lead\nA website lead gets a personal text **within seconds**, with two real openings. "
         "A reply of 1 or 2 books it (see the *Two-way SMS* workflow). No answer in 45 s: one friendly follow-up.\n\n"
         "**Demo vs production:** the HTTP nodes call a local simulator. Live, they become the **Twilio** node, "
         "the client's **CRM API** (Jobber, Housecall Pro, ServiceTitan...) and a push/SMS alert to the owner.",
         width=520, height=230, color=4),
    webhook(W1, "New web lead", "new-lead", (0, 340), respond_with_node=True),
    code(W1, P, (220, 340), lead_js),
    post(W1, "Text the lead (SMS)", "/mock/sms", (440, 340),
         [("to", "={{ $json.phone }}"), ("body", "={{ $json.sms }}"), ("wf", "Speed-to-Lead")]),
    post(W1, "Log lead in CRM", "/mock/crm/contacts", (660, 340), [
        ("phone", ref("phone")), ("name", ref("name")), ("email", ref("email")), ("service", ref("service")),
        ("source", "Website form"), ("stage", "Texted, waiting"),
        ("offer1", ref("offer1")), ("offer2", ref("offer2")),
        ("event", "Web lead texted with 2 openings"), ("wf", "Speed-to-Lead")]),
    post(W1, "Alert the owner", "/mock/owner", (880, 340), [
        ("text", f"=New web lead: {{{{ $('{P}').item.json.name }}}} · {{{{ $('{P}').item.json.service }}}}. Already texted with 2 openings."),
        ("wf", "Speed-to-Lead")]),
    node(W1, "Answer the website", "n8n-nodes-base.respondToWebhook", 1.1, (1100, 340),
         {"respondWith": "json", "responseBody": "{\n  \"ok\": true,\n  \"message\": \"Thanks! Check your phone in a few seconds.\"\n}", "options": {}}),
    node(W1, "Wait 45 s", "n8n-nodes-base.wait", 1.1, (220, 600), {"amount": 45, "unit": "seconds"},
         webhookId=uid(W1, "wait")),
    get(W1, "Did they reply?", "/mock/crm/contacts", (440, 600), [("phone", ref("phone"))]),
    if_node(W1, "Still waiting?", (660, 600), "={{ $json.stage }}",
            {"type": "string", "operation": "equals"}, "Texted, waiting"),
    post(W1, "Friendly follow-up", "/mock/sms", (880, 520), [
        ("to", ref("phone")),
        ("body", f"=Just checking in, {{{{ $('{P}').item.json.first }}}}! Want me to hold {{{{ $('{P}').item.json.offer1 }}}} for you? Reply 1 or 2 and you're booked."),
        ("wf", "Speed-to-Lead")]),
    post(W1, "Note follow-up in CRM", "/mock/crm/contacts", (1100, 520), [
        ("phone", ref("phone")), ("event", "Follow-up sent after 45 s"), ("wf", "Speed-to-Lead")]),
]
w1_con = chain("New web lead", P, "Text the lead (SMS)", "Log lead in CRM", "Alert the owner",
               "Answer the website", "Wait 45 s", "Did they reply?", "Still waiting?")
connect(w1_con, "Still waiting?", "Friendly follow-up", 0)
connect(w1_con, "Friendly follow-up", "Note follow-up in CRM", 0)

# ---------------------------------------------------------------- 2. missed call
W2 = "missed-call"
M = "Prepare text-back"
missed_js = OPENINGS_JS + r"""
const call = $input.first().json.body || {};
const phone = cleanPhone(call.From);
const sms = "Hi, this is Northfield Air & Heat. Sorry we missed your call, the crew is on a job right now! "
  + "What can we help you with? Text us here and we'll get you booked. Reply STOP to opt out.";
return [{ json: { phone, sms, callSid: call.CallSid || '' } }];
"""
w2_nodes = [
    note(W2, "About", (-40, 40),
         "## Missed-call text-back\nWhen a call rings out (no-answer, busy, failed), the caller gets a text within seconds, "
         "the CRM gets the lead and the owner gets an alert.\n\n**Live:** point the Twilio number's *call status callback* "
         "at this webhook and swap the HTTP nodes for the Twilio node and the CRM API.",
         width=520, height=210, color=4),
    webhook(W2, "Call status (Twilio)", "missed-call", (0, 320)),
    if_node(W2, "Call was missed?", (220, 320),
            "={{ ['no-answer', 'busy', 'failed'].includes($json.body.CallStatus) }}",
            {"type": "boolean", "operation": "true", "singleValue": True}),
    code(W2, M, (440, 300), missed_js),
    post(W2, "Text the caller (SMS)", "/mock/sms", (660, 300),
         [("to", "={{ $json.phone }}"), ("body", "={{ $json.sms }}"), ("wf", "Missed call")]),
    post(W2, "Add caller to CRM", "/mock/crm/contacts", (880, 300), [
        ("phone", f"={{{{ $('{M}').item.json.phone }}}}"), ("source", "Missed call"), ("service", "Missed call"),
        ("stage", "Texted, waiting"), ("event", "Missed call, texted back"), ("wf", "Missed call")]),
    post(W2, "Alert the owner", "/mock/owner", (1100, 300), [
        ("text", f"=Missed call from +{{{{ $('{M}').item.json.phone }}}}. Texted back automatically; I'll book them when they reply."),
        ("wf", "Missed call")]),
]
w2_con = chain("Call status (Twilio)", "Call was missed?")
connect(w2_con, "Call was missed?", M, 0)
w2_con.update({k: v for k, v in chain(M, "Text the caller (SMS)", "Add caller to CRM", "Alert the owner").items()})

# ---------------------------------------------------------------- 3. two-way SMS
W3 = "two-way-sms"
U = "Understand the reply"
reply_js = OPENINGS_JS + r"""
const msg = $('Customer texted (Twilio)').first().json.body || {};
const contact = $input.first().json || {};
const text = String(msg.Body || '').trim();
const low = text.toLowerCase();
const phone = cleanPhone(msg.From);
const name = contact.name || ('+' + phone);
const first = contact.name ? String(contact.name).split(/\s+/)[0] : '';
const hi = first ? `, ${first}` : '';

let intent = 'other', booking = '', offers = {};
if (/^(stop|stopall|unsubscribe|cancel|end|quit)\b/.test(low)) intent = 'stop';
else if (contact.offer1 && /^(1|one|first)\b/.test(low)) { intent = 'book'; booking = contact.offer1; }
else if (contact.offer2 && /^(2|two|second)\b/.test(low)) { intent = 'book'; booking = contact.offer2; }

let reply, stage, ownerText, service = '';
if (intent === 'stop') {
  reply = "You're unsubscribed from Northfield Air & Heat texts and won't get more messages. Reply START to resubscribe.";
  stage = 'Opted out';
  ownerText = `${name} opted out by text. No more automated messages.`;
} else if (intent === 'book') {
  reply = `You're booked for ${booking}${hi}! Free estimate at your home. Mike, our tech, will text when he's on the way.`;
  stage = 'Booked';
  ownerText = `Booked: ${name} · ${contact.service || 'estimate'} · ${booking}. It's on the schedule.`;
} else {
  offers = contact.offer1 ? { offer1: contact.offer1, offer2: contact.offer2 } : openings();
  reply = `Thanks${hi}! We can help with that. We can come ${offers.offer1} or ${offers.offer2} for a free estimate. Reply 1 or 2 to book.`;
  stage = 'Texted, waiting';
  ownerText = `${name} texted: "${text.slice(0, 80)}". Auto-replied with 2 openings.`;
  if (!contact.service || contact.service === 'Missed call') service = text.slice(0, 48);
}
return [{ json: { phone, text, intent, reply, stage, booking, ownerText, service, ...offers,
  event: intent === 'book' ? `Booked by text: ${booking}` : intent === 'stop' ? 'Opted out by text' : 'Replied by text' } }];
"""
w3_nodes = [
    note(W3, "About", (-40, 40),
         "## Two-way SMS: replies and booking\nReads every reply: **1 / 2** books the offered opening, **STOP** opts out "
         "(and the CRM remembers it), anything else gets a helpful answer with two openings. The owner sees each step.\n\n"
         "**Live:** set this webhook as the Twilio number's *incoming message* URL; swap the HTTP nodes for Twilio + CRM API. "
         "An AI step can classify free-text replies here.",
         width=560, height=230, color=4),
    webhook(W3, "Customer texted (Twilio)", "sms-inbound", (0, 340)),
    get(W3, "Find contact in CRM", "/mock/crm/contacts", (220, 340), [("phone", "={{ $json.body.From }}")]),
    code(W3, U, (440, 340), reply_js),
    post(W3, "Update CRM", "/mock/crm/contacts", (660, 340), [
        ("phone", "={{ $json.phone }}"), ("stage", "={{ $json.stage }}"), ("booking", "={{ $json.booking }}"),
        ("offer1", "={{ $json.offer1 }}"), ("offer2", "={{ $json.offer2 }}"), ("service", "={{ $json.service }}"),
        ("event", "={{ $json.event }}"), ("wf", "Two-way SMS")]),
    post(W3, "Text back", "/mock/sms", (880, 340), [
        ("to", f"={{{{ $('{U}').item.json.phone }}}}"), ("body", f"={{{{ $('{U}').item.json.reply }}}}"), ("wf", "Two-way SMS")]),
    post(W3, "Alert the owner", "/mock/owner", (1100, 340), [
        ("text", f"={{{{ $('{U}').item.json.ownerText }}}}"), ("wf", "Two-way SMS")]),
]
w3_con = chain("Customer texted (Twilio)", "Find contact in CRM", U, "Update CRM", "Text back", "Alert the owner")

OUT.mkdir(parents=True, exist_ok=True)
for fname, wf in [
    ("01-speed-to-lead.json", workflow("stlSpeedToLead01", "Speed-to-Lead · New web lead", w1_nodes, w1_con)),
    ("02-missed-call-text-back.json", workflow("stlMissedCall002", "Missed-call text-back", w2_nodes, w2_con)),
    ("03-two-way-sms-booking.json", workflow("stlTwoWaySms0003", "Two-way SMS · Replies & booking", w3_nodes, w3_con)),
]:
    (OUT / fname).write_text(json.dumps(wf, indent=2, ensure_ascii=False), encoding="utf-8")
    print("wrote", OUT / fname)
