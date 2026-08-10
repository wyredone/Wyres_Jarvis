---
name: post-as
description: "Post to a Slack channel under a staff role's name and avatar (Sarah, Tom, Bobby, Scout, Ava) via chat.postMessage username/icon overrides."
version: 1.0.0
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [slack, persona, role, staff, post]
    related_skills: [morning-brief]
---

# Post as a staff role

When work belongs to a staff role (support report → Sarah, PR summary → Tom, ads table → Bobby, research → Scout, content → Ava), post it in that role's channel **under that role's name**, so the office reads like an office.

## How

Use the terminal. `$SLACK_BOT_TOKEN` is in the environment; **never print it**.

```bash
curl -s -X POST https://slack.com/api/chat.postMessage \
  -H "Authorization: Bearer $SLACK_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<'JSON'
{"channel": "<CHANNEL_ID>", "username": "<Role>", "icon_url": "<AVATAR_URL>", "text": "<message>"}
JSON
```

Role → channel/avatar map lives in `knowledge/org.md` (the setup wizard fills the channel IDs). Check the response `"ok": true`; on `missing_scope`, fall back to posting normally with the text prefixed `*<Role>:*` and note the degraded mode once in `workspace/reports/issues.md` — do not retry the override every message.

## Rules

- Post-as is presentation, not identity theater toward the owner: if the owner asks who did something, the answer is honest — the staff are roles you play.
- Handoffs between roles quote the originating request **verbatim**.
- Approval-gated actions are still approval-gated regardless of which role posts.
