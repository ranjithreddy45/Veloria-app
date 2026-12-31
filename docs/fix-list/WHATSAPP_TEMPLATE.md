# WhatsApp template for the CRM fix list

Submit this in AiSensy (Manage → Templates → New), wait for Meta's approval,
then set `FIX_LIST_WHATSAPP_TEMPLATE=crm_fix_list` in the server's `.env`.
Until that variable is set, nobody gets the WhatsApp (email and bell still go).

| Field | Value |
|---|---|
| Template name | `crm_fix_list` |
| Category | UTILITY |
| Language | English (`en`) — if AiSensy shows it as `en_US`, also set `FIX_LIST_WHATSAPP_LANG=en_US` |
| Header | none |
| Footer | none |
| Buttons | none |

## Body

```
Hi {{1}}, you have {{2}} item(s) to fix in the Veloria CRM today. Please open your fix list: {{3}} Thank you.
```

The body must not end with a variable (Meta rejects that), hence the closing
"Thank you." after the link.

## Sample values (Meta asks for one per variable)

| Variable | What the CRM sends | Sample |
|---|---|---|
| `{{1}}` | the person's first name | `Nayana` |
| `{{2}}` | how many items are on their own list | `3` |
| `{{3}}` | the link to their fix list | `https://app.theveloriagrand.com/fix-list` |

## Notes

- The CRM sends the values in this order (name, count, link). AiSensy fills
  `{{1}}`, `{{2}}`, `{{3}}` by position, so the order in the body must stay the same.
- Sent at most once a day per person, at 10 AM India time, and only when they
  have something of their own to fix. A manager who only has team items gets
  the email and bell, not the WhatsApp.
- Only while `FIX_LIST_MODE=on`. In `preview` mode no WhatsApp goes to anyone.
