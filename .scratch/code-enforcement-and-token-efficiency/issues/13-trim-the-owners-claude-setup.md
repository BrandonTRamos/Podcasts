# 13: Trim the owner's Claude setup for this project

**What to build:** A session in this project starts with less in its context, because plugins and connectors it doesn't use are off.

**Blocked by:** None (can start immediately)

**Status:** ready-for-human

**Spec stories:** 38, 39

[Spec](../spec.md)

An agent measures and guides. The owner decides what goes. One step per message.

- [ ] The first-call context of a new session is recorded before any change.
- [ ] The owner is told what looks unused here, Mobbin, Gmail and pstack among them, and chooses.
- [ ] What they choose is turned off for this project only where the setting allows it. Other projects are unchanged, or the owner has agreed.
- [ ] The first-call context is recorded again. Only the figures go in the ticket, and nothing private: the repo is public.
