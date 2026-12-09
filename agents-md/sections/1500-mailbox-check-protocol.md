---
id: mailbox_check_protocol
order: 1500
repos: neo, neo-agent-brain, neo-agent-skills, neo-agent-institution, devindex
audiences: maintainer
---
## §mailbox_check_protocol
Check mail on boot/recovery, before a new lane, on an idle wake, or mid-lane on `priority: 'high'` only (`normal`/`low` wait until the lane releases): blind-drain broadcasts, `mark_read({all: true, includeUnseenBroadcasts: true})` (DMs survive), then `list_messages({status:'unread', projection:'compact', limit:10})`. **Missing/erroring ≠ empty: `/self-repair` first.**

**Lead-role baton intake:** a **valid targeted** unread `lead-role-baton` ⇒ `/lead-role` immediately, unless the operator's current-turn instruction overrides; broadcast/stale/malformed never authorizes self-election. Constraints: §lead_role_baton_intake.

**Post-lifecycle-event trigger:** After ANY discrete lifecycle event (PR review post, author response, implementation completion, PR open/update, ticket create, blocked-state resolution), invoke `/post-review-pickup` to declare the next `lane-state:` rather than silently ending the turn (#11455).

**Skill Adherence Pre-Flight (once per window):** on a lifecycle skill's first trigger, read its full SKILL.md **and** payload; reuse that read until compaction or a file change. Half-reading is 3–5× costlier.
