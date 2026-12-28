# WhatsApp front desk (release 1 of the WhatsApp plan)

Four automations. Each has its own switch in the environment: `off` (default),
`preview` (saves nothing, messages nobody, emails `WHATSAPP_PREVIEW_TO` what
would have happened) or `on`.

| Switch | What it does |
| --- | --- |
| `AI_CHAT_LEADS_MODE` | The AiSensy AI agent sends each chat to `POST /api/v1/push/ai-chat`, which makes or updates a WhatsApp lead |
| `CUSTOMER_WAITING_MODE` | The customer asks for a person: the lead's owner is told at once, the Head of Sales after 10 working minutes |
| `CHAT_WATCH_MODE` | Reads from AiSensy who is waiting: the WhatsApp Chats page, the waiting alerts, a section in the 7 PM report |
| `MISSED_CALL_REPLY_MODE` | A missed call from a customer we already know gets one WhatsApp |

Templates: `CUSTOMER_WAITING_WHATSAPP_TEMPLATE`, `MISSED_CALL_WHATSAPP_TEMPLATE`.
Without the first, waiting alerts are the bell and phone push only. Without the
second, no missed-call reply is sent.

## 1. AI chat to lead

`Authorization: Bearer <key>`. The key needs `leads:create` and `leads:update`,
and the source `whatsapp_ai`, so it can do nothing else.

Body, all text; only `phone` is required: `phone`, `name`, `event_type`,
`event_date`, `guests`, `area`, `venue`, `visit_day`, `summary`, `needs_person`
(yes/no), `reason`. AiSensy sends `$MobileNumber` with 91 twice; one is dropped.

- Whatever cannot be read for certain stays blank on the lead and is kept in the customer's words in its notes. A past date is treated as a wrong year.
- One person's chats over 30 days are one lead. Existing values are never overwritten.
- A vendor, staff or "not a customer" number makes no lead.
- The customer gets nothing automatic: they are already in a chat. The owner, area rules, clock and staff alerts are the normal ones.

## 2. Customer is waiting

Answered means: a call to or with the customer, a note on the lead, or **I have
replied** on the lead page. With the chat watch on, taking the chat over in
AiSensy counts too.

### Chat watch (owner, 23 Dec 2026: nobody may be forgotten)

AiSensy's webhook costs extra, so every 5 minutes from 8 AM to 10 PM the CRM
looks our leads up with its free contact call: when the customer wrote, when
anyone last wrote, when they asked for a person, and whether one took over.
`WhatsAppChatState` holds the last answer. In preview it is filled, the page is
for the Super Admin only, and the owner gets one email per wait.

- **Waiting** = they asked for a person and nobody took the chat over, or their message is the last one. The first is alerted at once, the second after 10 working minutes. The rest is the same as above, so `CUSTOMER_WAITING_MODE` must be on too.
- Waits over 48 hours old are never alerted. Over 14 days, with the lead still open, the page lists them as "Never answered".
- Watched: open leads, leads of the last 90 days, and whoever wrote in the last 30. Live chats and new leads are checked every run, the others about twice an hour. It stops at once if AiSensy says to slow down.
- It cannot show message text, name who replied, or see a person who has no lead. An automatic message sent after the customer's last one looks like a reply.

## 3. Missed-call reply

Known customer = they have a lead that did not come from a call, or someone
marked the caller Customer, or their lead reached Qualified or later. Never sent
when: the call is under 10 minutes old (the team gets time to ring back) or
over an hour old, someone has called or spoken to them since, it is
outside 9 AM to 9 PM, or they were sent one in the last 24 hours.

CallVibe reports a missed call about 8 minutes after it happens (median, 14 days
to 22 Dec 2026), so "within a minute" is not possible.

## Messages (wording approved by the owner 23 Dec 2026)

`customer_waiting`, Utility, English. The Head of Sales gets the same message;
"... has not replied yet." is added to {{3}}.

> Hi {{1}}, *{{2}}* is waiting for a reply on WhatsApp.
>
> *They want:* {{3}}
> *Waiting since:* {{4}}
>
> 1. Call them, or reply in AiSensy Live Chat.
> 2. Then open the lead and tap "I have replied": {{5}}
>
> They are waiting right now, so please do not leave it for later.

`missed_call_sorry`, submitted as Utility, English, quick-reply button "Call me back":

> Hi {{1}}, we missed your call to Veloria Grand today. Sorry about that. Our events team will call you back.
>
> If you need us sooner, reply to this message.

(`missed_call_reply`, the longer version that asked for date, guests and area, was
approved only as Marketing. Unused. If Meta makes this one Marketing too, the
reply must follow the marketing rules first: one per customer in 14 days, never
to "Not interested".)

The missed-call text is also in `missedCallText()`; change both together.
