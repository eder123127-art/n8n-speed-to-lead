# n8n Speed-to-Lead demo

Three n8n workflows for a home-service business (an HVAC company in the demo):

1. **Speed-to-Lead**: a website lead gets a personal text within seconds, with two real openings. No reply after 45 seconds? One friendly follow-up.
2. **Missed-call text-back**: when a call rings out, the caller gets a text right away and lands in the CRM.
3. **Two-way SMS booking**: replies of `1` or `2` book the offered opening, `STOP` opts out, anything else gets a helpful answer with two openings. The CRM and the owner are updated at every step.

**Watch the 2-minute demo:** https://eder123127-art.github.io/n8n-speed-to-lead/#work
(direct file: [speed-to-lead-demo.mp4](speed-to-lead-demo.mp4))

![Demo screen: website form, customer's phone, CRM pipeline and owner alerts](poster.jpg)

## What's in the repo

| Path | What it is |
| --- | --- |
| `workflows/01-speed-to-lead.json` | Webhook → Code (two openings in `America/New_York`, no Sundays) → SMS → CRM → owner alert → respond to the form → wait 45 s → check the CRM → follow-up only if the lead is still waiting |
| `workflows/02-missed-call-text-back.json` | Call-status webhook → IF the call was missed (no-answer, busy, failed) → SMS → CRM → owner alert |
| `workflows/03-two-way-sms-booking.json` | Inbound-SMS webhook → find the contact → read the reply (1 / 2 / STOP / other) → CRM → SMS → owner alert |
| `mock/` | Local stand-ins for the SMS provider, the CRM and the owner's phone, plus the demo screen |
| `tools/build_workflows.py` | Generates the three workflow files |
| `tools/record.mjs` | Records the demo video with Playwright |

## Demo vs production

In the demo, the HTTP Request nodes call the local simulator in `mock/`, so the whole flow runs on one machine with fictional 555-01xx numbers. For a real client they become:

- the **Twilio** node (or the SMS provider the client already uses), with the call-status and incoming-message webhooks pointed at these workflows;
- the client's **CRM API** (Jobber, Housecall Pro, ServiceTitan, HubSpot...);
- a push or SMS alert to the owner.

US business texting needs A2P 10DLC registration; STOP opt-out handling is already built in.

## Run it locally

```bash
# 1. n8n
docker run -d --name n8n-demo -p 127.0.0.1:5678:5678 \
  -e GENERIC_TIMEZONE=America/New_York -e TZ=America/New_York \
  -v n8n_demo_data:/home/node/.n8n docker.n8n.io/n8nio/n8n:latest

# 2. import and publish the workflows
docker cp workflows n8n-demo:/tmp/wf
docker exec n8n-demo n8n import:workflow --separate --input=/tmp/wf
for id in stlSpeedToLead01 stlMissedCall002 stlTwoWaySms0003; do
  docker exec n8n-demo n8n publish:workflow --id=$id
done

# 3. the simulator and the demo screen
node mock/server.mjs        # then open http://localhost:5680
```

The workflows reach the simulator at `http://host.docker.internal:5680` (Docker Desktop). To point them elsewhere: `python tools/build_workflows.py http://your-host:5680`.

## About

Built by **João Pedro Soares**: n8n automations, websites and integrations, white-label for agencies. Async by email or Slack, based in Brazil (UTC−3).

Contact: eder123127@gmail.com
