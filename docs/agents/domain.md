# Domain docs

## Before exploring, read these

TinCan is a single context. Read the relevant terms in [the root glossary](../../CONTEXT.md) and decisions in [docs/adr](../adr). Find the definitions with `rg -n '^### |^[*][*]' CONTEXT.md`.

## File structure

Keep one root `CONTEXT.md` and `docs/adr/`. If a future split introduces `CONTEXT-MAP.md`, follow it to the relevant glossaries and check both root and context-scoped ADRs. Continue silently if a file is absent. The domain-modeling skill creates files as decisions are resolved.

## Use the glossary's vocabulary

Use its terms in tickets, proposals, hypotheses and test names. Avoid synonyms it rules out. Reconsider unfamiliar terms or flag a genuine gap for `/domain-modeling`.

## Flag ADR conflicts

Name the conflicting ADR and explain why it should be reconsidered before proposing a different decision.
