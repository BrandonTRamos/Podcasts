# 09: Check locked listening on the iPhone

**What to build:** Proof, on the owner's iPhone, that playback still works while locked after the queue player was split.

**Blocked by:** 08

**Status:** ready-for-human

**Spec stories:** 32, 33

[Spec](../spec.md)

Follow `docs/iphone/phone-checks.md`, and "Guiding the owner" in `docs/agents/issue-tracker.md`: one step per message. An agent prepares and guides it. Ask for one short sitting.

- [ ] The build has 07 and 08, and automated checks pass, before the owner is asked for anything.
- [ ] An episode plays on while the phone is locked.
- [ ] The next queued episode starts while the phone is locked.
- [ ] An interruption pauses playback, and it carries on as it did before.
- [ ] After closing and reopening the app, the place is kept.
- [ ] Record the build, iOS version, what was seen and what wasn't tried under Comments. Leave anything untried unticked. Faults found become tickets.
