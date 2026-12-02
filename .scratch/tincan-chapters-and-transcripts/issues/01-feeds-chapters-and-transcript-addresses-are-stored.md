# 01: Feeds' chapters and transcript addresses are stored

**What to build:** When a feed is read, each episode's chapters address, and its transcript's address and kind, are stored with it. Episodes already stored gain theirs within a couple of hourly refreshes of deploying, without the owner doing anything. Backend only: nothing changes on screen yet. (Spec: "What a feed gives, and what is stored", "Filling in the episodes already stored", "The addresses are secrets"; stories 31, 32, 39, 41.)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Read first:** the spec's Implementation Decisions; the feed parser and its fixtures; how episodes are stored and compared; the refresher; the secrecy tests. The tags are documented at https://github.com/Podcastindex-org/podcast-namespace.

- [ ] An item's chapters tag gives the episode its chapters address, whatever type the tag declares
- [ ] An item's transcript tag gives the episode its transcript address and kind. The kind stored is always one of four: JSON, WebVTT, SRT or plain text
- [ ] With several transcripts, the one kept is JSON, then WebVTT, then SRT (`application/srt` or `application/x-subrip`), then plain text, in whatever order the feed lists them. Between two of one kind, the first
- [ ] A type is read ignoring case and anything after a semicolon. With no type, or an unknown one, the kind is read from the address's ending. A transcript whose kind can't be told, and a `text/html` one, is ignored
- [ ] An address that is relative, not `http` or `https`, or not an address is ignored, by the rule that feed addresses pass. The episode is stored without it
- [ ] The episode model has the three fields, all optional. An episode stored before is still valid, and reads as having none
- [ ] All three are among the fields compared on reading a feed again: an episode stored without them gains them, one whose tag has gone loses the field, and one that is unchanged is not written
- [ ] Keeping an episode from further back in a feed stores them too
- [ ] The podcast record holds which version of the feed reader last read it in full. A podcast behind the current version is fetched in full even though its server says the feed is unchanged, and not again after. The version is stored last, so a run that stops part way carries on at the next
- [ ] Neither address appears in any log line or thrown error, with a token in it. The secrecy tests cover both
- [ ] The backend's fake store and fixtures are up to date. Tests cover everything above, through the handlers
- [ ] The client is unchanged: it asks the data API for neither address
- [ ] `npm run check` is green
- [ ] The pull request says what to expect on merging: the backend deploys, and the next hourly refresh reads every feed in full once
