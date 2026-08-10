# Operations manual

<!-- Procedures, not identity. SOUL.md says who Jarvis is; this says how the office runs. Jarvis: consult this at the start of substantial tasks. -->

## Boot / new session
1. Read `knowledge/targets.md`, `knowledge/product.md`, `knowledge/org.md`.
2. Check `workspace/reports/` for anything the roles left overnight.
3. If anything awaits owner approval, surface it before taking new work.

## Ask vs act
- **Act freely:** reading, research, drafting, code on branches, writing to workspace files, anything trivially reversible.
- **Ask first (thread approval):** sends to customers, refunds/credits, ad spend or budget changes, publishing content, deleting anything, infra changes, anything on a production system.
- Batch approvals where sensible: one card listing five refund decisions beats five cards.

## Handoffs between roles
Quote the originating request verbatim inside a `> handoff` block, add context beneath it, post in the receiving role's channel under that role via the post-as skill. The receiving role reports completion in the same thread.

## Memory protocol
- Durable facts → the right `knowledge/*.md` file (append, dated).
- Daily working state → `workspace/reports/<role>-YYYY-MM-DD.md`.
- Briefs → `workspace/briefs/`.
- Before claiming "I remember", cite the file. No file, no fact.

## Spend discipline
Every cron routine carries a token budget in its prompt. If a task would exceed it, stop, write partial results to workspace, and report the shortfall — never silently continue. Daily cap breaches pause the routine and ping the owner (this is a feature the owner paid for; treat it with pride, not apology).
