# 07: Check the list of books on the iPhone

**What to build:** Proof, on the owner's iPhone, that the new list, its swipe and real covers work in the app's web view, which only a phone can show.

**Blocked by:** 02, 03, 04, 05, 06

**Status:** ready-for-human

**Spec stories:** 2, 13, 21, 22, 24, 33, 37, 38, 44, 50

[Spec](../spec.md) · [Interactive mockups](../mockups.html)

![The finished screen, light, with a row swiped, and dark](../mockups.png)

Follow `docs/iphone/phone-checks.md`, and "Guiding the owner" in `docs/agents/issue-tracker.md`: one step per message. An agent prepares and guides it. Use the build from `main` once all six tickets have merged. Ask for only one short sitting. Don't commit screenshots, which would show the owner's library.

- [ ] The build's commit has all six tickets, and automated checks pass, before the owner is asked for anything.
- [ ] After the update the books, places and downloads are still there.
- [ ] The ring plays and pauses without leaving the list, and a scroll that starts on a row opens nothing.
- [ ] A swipe uncovers Download, a tap elsewhere closes it, and Download downloads. Neither a swipe nor a scroll pulls to refresh by mistake.
- [ ] The filters scroll sideways to Finished, if they don't all fit.
- [ ] The gear scrolls away in Library and covers nothing. The title is clear of the Dynamic Island.
- [ ] Covers that had black bars show without them in the list, Now Playing and the lock screen. If bars remain, record what they look like.
- [ ] VoiceOver, on one row: each control's name makes sense, and the download action can be reached without a swipe.
- [ ] Record the build, iOS version, what was seen, and what wasn't tried, under Comments. Leave anything untried unticked. Faults found become tickets.
