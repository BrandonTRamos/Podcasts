# 09: Check locked listening on the iPhone

**What to build:** Proof, on the owner's iPhone, that playback still works while locked after the queue player was split.

**Blocked by:** 08

**Status:** done

**Spec stories:** 32, 33

[Spec](../spec.md)

Follow `docs/iphone/phone-checks.md`, and "Guiding the owner" in `docs/agents/issue-tracker.md`: one step per message. An agent prepares and guides it. Ask for one short sitting.

- [x] The build has 07 and 08, and automated checks pass, before the owner is asked for anything.
- [x] An episode plays on while the phone is locked.
- [x] The next queued episode starts while the phone is locked.
- [x] An interruption pauses playback, and it carries on as it did before.
- [x] After closing and reopening the app, the place is kept.
- [x] Record the build, iOS version, what was seen and what wasn't tried under Comments. Leave anything untried unticked. Faults found become tickets.

## Comments

**2026-12-22, build 77.1 from `main` (07 and 08 in it), iOS 27.3, Bluetooth output, Smart Speed and Voice Boost on.** All four checks passed. The owner's account and the app's own log agree, except on the gap below.

- **Playing on while locked**: 30 s from the lock to the episode's end, then on into the next. Later, 59 s locked before the timer rang.
- **The next queued episode**: `ended` and `moved on` came 14 ms apart while locked, and `playing` 4.3 s after the end. The owner noticed no gap. It wasn't fetched ahead, as the Smart Speed engine never does that (`supportsPrefetch`). The split didn't change this.
- **An interruption**: a timer from the Clock app. It paused at once, and carried on by itself at the same place 3.7 s later, as soon as iOS said to.
- **The place**: paused at 205.1 s, closed from the app switcher, and loaded again at 205.1 s.

**Not tried on this build**: losing the output (the log has it only on build 73.1, from before the split), a call or Siri, a stored copy, a book, and the standard engine, which plays with Smart Speed off. More than about two minutes locked wasn't tried either.
