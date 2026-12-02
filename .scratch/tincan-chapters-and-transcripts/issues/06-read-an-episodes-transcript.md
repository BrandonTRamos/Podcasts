# 06: Read an episode's transcript

**What to build:** An episode with a transcript has a Transcript pill beside Notes and Links on its screen. Opening it loads the transcript and shows it as passages, each with its time and, where the file names one, its speaker. Tapping a time plays the episode from there. This ticket reads the JSON and WebVTT formats. Ticket 07 adds the other two. (Spec: "Fetching a file for the client", "Reading a transcript", "The client's boundary", "The transcript's place on screen"; stories 22 to 29, 33, 38 to 40.)

**Blocked by:** 01, 02

**Status:** done

**Read first:** the spec's Implementation Decisions; ticket 02's query and its shared fetch, which this reuses; the show notes component, its pills and its timestamp buttons, and its tests. The formats: https://github.com/Podcastindex-org/podcast-namespace for JSON, and the W3C's WebVTT.

- [x] A new query, for the signed-in owner only, takes an episode's ID and answers with its transcript's cues: found, none or unavailable. It answers none without fetching when the episode has no transcript address, or no longer exists
- [x] It fetches with ticket 02's shared fetch, limited to 10 MB. A transcript whose cues come to more than 1 MB of text is answered as unavailable. AppSync's own limit is checked, and recorded in the pull request
- [x] A cue has its start in seconds or none, its speaker if the file names one, and its text
- [x] The file is read as what it is, not as what the feed called it: one that starts with the WebVTT header is WebVTT, and one that parses as JSON with a list of segments is JSON, whatever kind was stored
- [x] JSON: each segment's start, speaker and body
- [x] WebVTT: each cue's start and text. A voice tag gives the speaker. Every other tag and inline timestamp is removed, character references are read as characters, and notes, styles and regions are skipped
- [x] Passages that follow one another from one speaker are joined into a cue of a few sentences, which takes the first one's start, by the spec's rule. The numbers chosen are recorded
- [x] A passage with a bad time is kept without it. A cue with no text is dropped. No cues is none
- [x] A file of a kind not read yet (SRT, plain text) is answered as unavailable, until ticket 07
- [x] The transcript address appears in no log line, thrown error or answer, with a token in it, whether the file is found, missing, too large, too slow or not readable. The secrecy tests cover it
- [x] The new function is in the backend, may reach the data API, and is covered by the alerts and the Node version rule without being named in either
- [x] An episode, as the client sees it, says whether it has a transcript, learned from the transcript's kind. The client asks the data API for neither address. An episode from an older local copy, a stored download or a feed search counts as having none
- [x] The data API has a call for an episode's transcript. It throws when the backend can't be reached, and when the backend answers unavailable. What it finds is remembered in memory for the session, for the last 3 episodes. A failure isn't. Nothing is written to device storage
- [x] The Transcript pill shows only for an episode that has one. The pills appear when the notes have text or the episode has a transcript
- [x] Nothing is asked for until Transcript is chosen. While it loads the card says so. If it fails the card says so and offers to try again. Opening it a second time shows it at once
- [x] Each cue shows its time as a button, its speaker when named and different from the cue before, and its text. A cue with no time has no button
- [x] A time button plays the episode from that time as a show-notes timestamp does, and is disabled in the same cases: offline and not downloaded among them
- [x] Text and speakers are rendered as text. A transcript full of markup shows as that text, and nothing in it runs or loads
- [x] The fake data API can hold a transcript for an episode, fail, and say how often it was asked. Tests drive the whole app over it, and the handlers over the fake store with HTTP faked
- [x] The existing show-notes tests pass with no assertion changed
- [x] The parsers are run once over real JSON and WebVTT transcripts from at least three public feeds, and the pull request says what was found. No file is committed
- [x] `CONTEXT.md` gains **Transcript** and **Cue**
- [x] `npm run check` is green

## Notes

- **Joining**: a cue ends where the speaker changes, at the first sentence end once it has 200 characters, and before it would pass 500 (one passage longer than that is a cue by itself). A timed passage doesn't join a cue with no time, so a bad time loses no good one after it. Constants `CUE_SENTENCES_AFTER` and `CUE_LONGEST` in `amplify/episodeFiles/readTranscript.ts`.
- **1 MB of cues** is measured as the cues' JSON, what is carried back. AppSync's limit is 5 MB, "Resolvers, functions, and handlers response size", not adjustable (https://docs.aws.amazon.com/general/latest/gr/appsync.html). Lambda's own is 6 MB for a synchronous response (https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html).
- **Found in real files**: Transistor's JSON writes `startTime` as a string ("8.559999"), so a start written as a number in a string is read. Transistor's and Omny's WebVTT tag a voice only where the speaker changes, so a WebVTT cue without a voice tag keeps the speaker before it.
