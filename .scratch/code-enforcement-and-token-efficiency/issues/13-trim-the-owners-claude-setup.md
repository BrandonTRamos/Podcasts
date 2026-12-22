# 13: Trim the owner's Claude setup for this project

**What to build:** A session in this project starts with less in its context, because plugins and connectors it doesn't use are off.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 38, 39

[Spec](../spec.md)

An agent measures and guides. The owner decides what goes. One step per message.

- [x] The first-call context of a new session is recorded before any change.
- [x] The owner is told what looks unused here, Mobbin, Gmail and pstack among them, and chooses.
- [x] What they choose is turned off for this project only where the setting allows it. Other projects are unchanged, or the owner has agreed.
- [x] The first-call context is recorded again. Only the figures go in the ticket, and nothing private: the repo is public.

## Comments

**2026-12-22, Claude Code 2.1.355, in T3 Code.** The owner turned off all that was suggested, for this project only, in `.claude/settings.json`: pstack, Mobbin (plugin and connector), the Gmail, Claude Docs and T3Code-Pop_os connectors, and Artifacts.

| Tokens | Before | After |
| --- | --- | --- |
| First call of a new session | about 49,200 | 34,500 |
| Added just after it, as connectors come in | about 12,000 | none |
| **Together** | **about 61,000** | **34,500** |

- "Before" is the median of the day's sessions. The 12,000 was measured in plain `claude -p` sessions, with and without the connectors. "After" is one new T3 Code session.
- **Artifacts were most of it**, and weren't on the spec's list: about 13,300 for the built-in tool, and 7,300 for the server that replaces it a moment later. The spec's three candidates came to about 1,800.
- **What is lost**: Claude can't publish pages to claude.ai from this project.
- To turn one back on, remove its line. Skills synced from claude.ai (about 3,500, by Claude Code's estimate) are still on: the plugin setting tried for them changed nothing.
- `.claude/settings.json` doesn't count as an iPhone build input.
