# TinCan: richer chapters, and transcripts

Status: ready-for-agent

Tickets: `issues/01` to `issues/08`. See "Order of work".

## Problem Statement

TinCan finds an episode's chapters in one way only: by reading timestamps out of its show notes. Many publishers don't write them there. They list chapters in a file their feed points to, or put them in the audio file itself, and TinCan sees neither. So most episodes that have chapters show none.

Where chapters are found, I can only step to the one before or after. I can't see the list, or go straight to the one I want.

Feeds also point to transcripts, and TinCan ignores them. I can't read what was said, search it, or go to where something was said.

## Solution

On the web app and the iPhone app:

- TinCan takes an episode's chapters from the best place that has them: the publisher's chapters file, then the audio file itself (iPhone app only), then the show notes as now.
- In now playing, tapping the chapter's title opens the list of chapters. Each shows its title, start and length, and its picture and link where the publisher gives them. Tapping one goes to it.
- While a chapter with its own picture plays, now playing shows that picture.
- An episode with a transcript has a Transcript pill beside Notes and Links. It loads when opened. I can search it, and tap a time in it to play from there.

Nothing changes for episodes that have none of this. Show-notes chapters work as before.

## Language

New terms, used throughout. Each is added to `CONTEXT.md` by the first ticket that builds it.

- **Chapter**: a stretch of an episode with a title, from where it starts to where the next one does.
- **Published chapters**: the chapters in a file that the episode's feed points to. _Avoid_: JSON chapters, Podcasting 2.0 chapters, cloud chapters.
- **Embedded chapters**: the chapters held in the audio file itself. _Avoid_: ID3 chapters, MP4 chapters.
- **Show-notes chapters**: the chapters read from timestamps in the show notes. What TinCan has today.
- **Transcript**: the episode's words as text, in a file that its feed points to.
- **Cue**: one passage of a transcript, with the time it is spoken at if the file says, and who speaks it if the file says.

## User Stories

Chapters

1. As the owner, I want chapters that a publisher lists in its chapters file to show in now playing, so that episodes without timestamps in their show notes still have chapters.
2. As the owner, I want published chapters used before show-notes chapters when an episode has both, so that I get the publisher's own list.
3. As the owner on the iPhone app, I want chapters held in the audio file to show, so that episodes with no chapters file still have chapters.
4. As the owner, I want show-notes chapters to work exactly as now when nothing better is found, so that nothing I rely on is lost.
5. As the owner, I want chapters that start past the end of the file left out, so that I can't step to somewhere that isn't there.
6. As the owner, I want the previous and next chapter buttons and the marks on the seek bar to follow whichever chapters are in use, so that they all agree.
7. As the owner, I want chapters that a publisher marks as not for its table of contents left out, so that I don't see markers meant for other things.
8. As the owner, I want a chapters file that can't be fetched or read to cost me nothing, so that I still get embedded or show-notes chapters.

The chapter list

9. As the owner, I want to tap the chapter's title in now playing to see every chapter, so that I know what the episode covers.
10. As the owner, I want each chapter's start and length shown, so that I can judge what to skip.
11. As the owner, I want the chapter that is playing marked and in view when the list opens, so that I know where I am.
12. As the owner, I want to tap a chapter to go straight to its start, so that I don't step through the ones between.
13. As the owner, I want the list to close once I've chosen, so that I'm back at the controls.
14. As the owner, I want to close the list without choosing, so that looking costs nothing.
15. As the owner, I want a paused episode to stay paused when I choose a chapter, so that choosing only moves my place.
16. As the owner using a screen reader, I want the list announced as a list, with the playing chapter said to be current, so that I can use it without seeing it.

Chapter links and pictures

17. As the owner, I want a chapter's link shown in the list, so that I can open what it refers to.
18. As the owner, I want that link to open outside TinCan with no way back into it, so that a publisher's page can't reach my account.
19. As the owner, I want a chapter's picture beside it in the list, so that I can find a chapter by eye.
20. As the owner, I want now playing to show the playing chapter's picture, so that I see what the publisher meant me to see.
21. As the owner, I want the podcast's artwork back when a chapter has no picture, its picture fails to load, or I'm offline, so that there is never a hole where the artwork goes.

Transcripts

22. As the owner, I want a Transcript pill on an episode that has one, so that I know it is there.
23. As the owner, I want no Transcript pill on an episode without one, so that I'm not offered what doesn't exist.
24. As the owner, I want the transcript fetched only when I open it, so that browsing episodes costs nothing extra.
25. As the owner, I want to be told plainly when a transcript can't be loaded, and to be able to try again, so that I'm not left looking at nothing.
26. As the owner, I want each passage to show its time, so that I know where in the episode it is.
27. As the owner, I want to tap a passage's time to play the episode from there, so that I can hear what I've just read.
28. As the owner, I want those times disabled when the episode can't play (offline and not downloaded), so that the transcript behaves as show-notes timestamps do.
29. As the owner, I want to see who is speaking where the file says, so that I can follow a conversation.
30. As the owner, I want a transcript without times still shown as text, so that I can read it.
31. As the owner, I want transcripts in every common format to work, so that it doesn't matter which one a publisher chose.
32. As the owner, I want the best format chosen when a feed offers several, so that I get times and speakers where they exist.
33. As the owner, I want a transcript I've opened to open at once the second time, so that going back to it isn't slow.

Searching a transcript

34. As the owner, I want to search inside a transcript, so that I can find where something was said.
35. As the owner, I want only the passages that match shown, with the matching words marked, so that I can scan the results.
36. As the owner, I want to tap a result's time to play from there, so that search leads straight to listening.
37. As the owner, I want to be told when nothing matches, and to get the whole transcript back by clearing the search, so that I'm never stuck.

Safety, and the things that must not break

38. As the owner, I want a publisher's chapters, links, pictures and transcript text treated as untrusted, so that a feed can't run code in TinCan or send me somewhere unsafe.
39. As the owner with private feeds, I want the addresses of chapters files and transcripts kept as secret as the feed's own address, so that an access token in one never reaches a log.
40. As the owner, I want a huge or slow file to fail quickly and cheaply, so that one publisher can't run up my bill or hang my screen.
41. As the owner, I want episodes I already have to gain their chapters and transcripts without my doing anything, so that the feature isn't only for episodes published from now on.
42. As the owner, I want offline playback to work exactly as now, so that this costs me nothing where I have no signal.
43. As the owner, I want TinCan's device storage left alone, so that chapters and transcripts can't crowd out my library's local copy or my unsynced listening changes.
44. As the owner on the iPhone app, I want reading a file's chapters never to delay or interrupt the audio, so that playback stays as reliable as it is.

For agents

45. As an agent taking a ticket, I want each ticket to say what it builds, what gates it and how it is verified, so that I can finish it without asking.
46. As an agent adding a parser, I want its limits and its outcomes decided, so that I don't invent them.

## Implementation Decisions

### Decided without discussion

The owner gave the scope and left the rest to be decided here. These are the calls made on his behalf. Each is cheap to change.

- **A better source replaces a worse one when it arrives.** Now playing shows the best chapters it has so far. Nothing waits. So an episode with both show-notes and published chapters may show the first for a moment, then the second. The other choice, to show nothing until every source has answered, would delay show-notes chapters on every episode and needs a rule for a source that never answers.
- **Chapters and transcripts are kept in memory for the session, and never in device storage.** The scope allowed either. Device storage is small, and it holds the library's local copy and listening changes not yet synced.
- **Chapters marked as not for the table of contents are dropped altogether**: from the list, the steps, the marks, and the picture shown.
- **Embedded chapters give titles and start times only.** No pictures or links from the file.
- **Embedded chapters are for the iPhone app only.** A browser gives a page no way to read them.
- **Short passages are joined into cues of a few sentences.** Transcript files are often one caption line, or one word, at a time.
- **`text/html` transcripts are not taken.** The four kinds the scope names are.
- **Transcripts are on the episode's screen only**, not in now playing, and don't follow along with playback.
- **Already stored episodes are filled in by reading every feed in full once more** after the first ticket deploys. Without that, a feed that hasn't changed is never read again, and its episodes would never gain their addresses.
- **Two queries and two functions**, one for chapters and one for transcripts, as every existing query has a function of its own.
- **The test seams** are the existing ones. See "Testing Decisions".

### What a feed gives, and what is stored

- From each item, the feed parser takes the address of its chapters file, and the address and kind of one transcript.
- Both addresses must be absolute `http` or `https`, by the same rule that feed addresses pass. Anything else is ignored, and the episode is stored without it.
- The chapters tag is taken whatever type it declares. The file is judged when it is read.
- **Which transcript**, when an item lists several: JSON, then WebVTT, then SRT (`application/srt` or `application/x-subrip`), then plain text. Between two of one kind, the first listed. Language is ignored.
- The kind is read from the tag's type, ignoring case and anything after a semicolon. With no type, or one not known, it is read from the address's ending (`.json`, `.vtt`, `.srt`, `.txt`). A transcript whose kind can't be told either way is ignored.
- **The episode record gains three optional fields**: the chapters address, the transcript address, and the transcript's kind, which is always one of the four when there is a transcript address. Episodes stored before have none, and stay valid.
- All three are among the fields compared when a feed is read again, so a change to any is stored, and an episode whose tag has gone loses the field.
- Keeping an episode from further back in a feed stores them too, as it stores everything else of the episode.
- Search results from a feed's older episodes don't carry them. An episode has chapters and a transcript once it is kept.

### Filling in the episodes already stored

- A refresh asks each feed's server whether it has changed, and reads nothing if not. So adding fields to the parser reaches a stored episode only when its feed next changes, which for a finished podcast is never.
- The podcast record gains a number: which version of the feed reader last read it in full. The refresher holds the current version. A podcast that is behind is fetched without asking whether it has changed, and the number is stored last, after its episodes.
- So after the first ticket deploys, the next hourly run reads every feed in full once. A run that fails or times out part way carries on at the next, as only the podcasts done are marked.
- An episode is written only if a field differs, so most are not written at all.
- Raising the number is how any later change to what is taken from a feed reaches the stored episodes.

### The addresses are secrets

- A private feed's chapters and transcript addresses can carry its access token. They are treated as the feed's own address is: never logged, never in an error, never in what a query returns.
- **The client never asks the data API for either address.** It learns that an episode has a transcript from the transcript's kind, which is not a secret.
- Chapter pictures and links are different. They are the publisher's public content, meant to be shown, and they are returned to the client.

### Fetching a file for the client

- The browser can't fetch these files itself: most hosts don't allow it. So the backend does, in two new queries, each given an episode's ID: one for its published chapters, one for its transcript. Only the signed-in owner may call them.
- Each looks the episode up, fetches the address stored on it, reads the file and answers with plain data. Each answers one of three ways: **found**, with the chapters or cues; **none**, when the episode has no such address, no longer exists, or the file holds nothing usable; **unavailable**, when the file couldn't be fetched, was too large, or took too long.
- The backend answers "none" without fetching anything when the episode has no address.
- **One shared fetch** does the work for both, with the same promises that fetching a feed makes: `http` and `https` only, it never throws, and nothing it returns holds the address. It adds a time limit of 10 seconds and a size limit. It refuses a file whose stated length is over the limit, and stops reading one that runs past it.
- Size limits: 1 MB for a chapters file, 10 MB for a transcript file. A transcript whose cues come to more than 1 MB of text is answered as unavailable. That must stay under what AppSync will carry: the ticket checks AppSync's limit and records it.
- Each handler is wrapped as the others are, so an unexpected failure is logged and rethrown with every address replaced.
- Nothing is kept by the backend. Each call fetches the file again.

### Reading published chapters

- The file is the Podcasting 2.0 chapters format: a list of chapters, each with a start in seconds, and optionally a title, a picture, a link, and a flag that takes it out of the table of contents.
- A chapter is kept if its start is a number of seconds, zero or more. One flagged as not for the table of contents is dropped.
- Chapters are put in order of start. Of two with the same start, the first is kept.
- A picture or a link is kept only if it is an absolute `http` or `https` address. A chapter with a bad one keeps its place and loses only that.
- Fewer than two chapters left means none.
- A chapter with no title is called "Chapter N", by its place, as show-notes chapters without one are.
- End times, locations and everything else in the file are ignored.

### Reading a transcript

- A cue is: its start in seconds, or nothing when the file gives no time; its speaker, if the file names one; and its text. This is the shape the scope gave: `{ startSeconds: number | null; speaker?: string; text: string }`.
- **The file is read as what it is, not as what the feed called it.** Servers mislabel. A file that starts with the WebVTT header is WebVTT. One that parses as JSON with a list of segments is the JSON format. One with SRT's timing lines is SRT. Anything else is plain text. *Decided while building (ticket 07):* the stored kind is never used to read the file. Content that matches no format is plain text, so the kind never gets a say; it only tells the client that the episode has a transcript.
- **JSON**: each segment's start, speaker and body.
- **WebVTT**: each cue's start and text. A voice tag gives the speaker. Every other tag and inline timestamp is removed, and character references are read as the characters they stand for. Notes, styles and regions are skipped. *Decided while building (ticket 06):* a cue with no voice tag is spoken by whoever spoke last, since files often tag only a change of speaker. Before the first voice tag there is no speaker.
- **SRT**: each block's start and text, with its formatting tags removed.
- **Plain text**: one cue for each paragraph, with no time and no speaker.
- **Joining**: passages that follow one another from the same speaker are joined into one cue, which takes the first one's start. A cue ends where the speaker changes, at the first sentence end after about 200 characters, or at 500 characters whatever comes. Plain text is not joined: its paragraphs are the publisher's own. The ticket may tune the numbers, and records what it chose.
- A passage with a time that isn't a number of seconds, zero or more, is kept without its time. A cue with no text is dropped. No cues means none.
- Cue text is plain text from here on. Nothing in it is ever treated as markup.

### The client's boundary

- The data API gains two calls, each taking an episode's ID: one for its published chapters, one for its transcript. Each answers with what was found, or that there is none, and throws when the backend can't be reached, as getting show notes does. "Unavailable" from the backend is a failure to the caller too.
- **Asked once a session.** What is found, and "none", are remembered in memory for the session: chapters for the last 50 episodes asked about, transcripts for the last 3. A failure is not remembered, so opening again tries again. Signing out forgets them all. Nothing is written to device storage.
- An episode, as the client sees it, gains whether it has a transcript. One from a local copy made before this, or from a search of a feed's older episodes, counts as having none.
- A chapter, as the client sees it, gains an optional picture and an optional link. Show-notes and embedded chapters have neither.

### Which chapters are used

- In order: published chapters, then embedded chapters, then show-notes chapters. The first that has two or more chapters inside the file's length wins.
- Chapters starting at or past the known length are left out before counting, as now.
- Each source is asked for by itself, and none waits for another. Whatever has answered so far is used, and a better source takes over when it arrives.
- A source that fails counts as having none. Offline, published and show-notes chapters both fail, as show-notes chapters do today, so only embedded chapters can show.
- The chapter's title bar, the previous and next buttons, the seek bar's marks, the list and the picture all use the same chapters.

### The chapter list

- The chapter's title in now playing becomes a button. It opens a dialog titled Chapters, built as the app's other dialogs are. Before the first chapter, where the bar says how many chapters there are, it opens the list too.
- Each row is a button with the chapter's title, its start, and its length: to the next chapter's start, or to the end of the file for the last. The last has no length when the file's length isn't known.
- The chapter playing is marked, said to be current to a screen reader, and scrolled into view as the list opens.
- Choosing a row seeks to that chapter's start and closes the list. It doesn't start or stop playback.
- Escape, a tap outside and a Close button close it without seeking.
- While the file has failed, rows can't be chosen, as the steps can't.

### Chapter links and pictures

- A chapter's link is shown in its row, beside the button and not inside it. It goes through the same check and opens the same way as a link in the show notes: a new browsing context, no opener, no referrer.
- A chapter's picture is shown small in its row. One that fails to load shows nothing, and the row is otherwise unchanged.
- In now playing, the artwork is the playing chapter's picture when it has one. A chapter without one shows the podcast's artwork: a picture doesn't carry over from the chapter before.
- The podcast's artwork also shows when the picture fails to load, and when the device is offline.
- Pictures are fetched with no referrer. An `http` address is asked for over `https`, as the web app can't show one otherwise.
- The mini player, the lock screen and the OS media controls keep the podcast's artwork.

### Embedded chapters on the iPhone app

- When native audio has an episode's file ready, it reads the file's chapters with Apple's own API, off the main queue. Playback never waits for it. A file with none, or a failed read, changes nothing.
- It does so for a stream and a stored copy alike, and again when one replaces the other: a publisher can send a different file each time (ADR 2).
- A result that arrives after another episode has loaded is thrown away.
- **A pure Swift helper**, with no Apple audio in it, turns what the file gave into the chapters reported: starts that are numbers of seconds, zero or more; in order; one for each start; titles trimmed and cut to 200 characters; at most 100 chapters; fewer than two means none. It has unit tests on the macOS runner.
- The loaded episode's state, as native code reports it, gains its chapters once they are read. They are missing until then, and when the file has none. The limits above keep the state small: it is reported about twice a second while playing.
- Native code tells JavaScript when they arrive, by the rules for every state change: never in the background, where JavaScript asks on its return.
- The player's state, as the app sees it, gains the loaded file's embedded chapters. The web's player reports none.
- **Unknown, to be proven by the ticket**: whether Apple's API reads chapter frames from an MP3, as it does from an MP4. Most podcasts are MP3. A test on the macOS runner reads a small file of each kind through the real API. If MP3 is not read, the ticket ships what works, records the finding in `docs/iphone/`, and adds a follow-up ticket to this feature for a reader of our own. It does not write one itself.

### The transcript's place on screen

- The pills above the show notes gain Transcript, shown only for an episode that has one. The pills appear when the notes have text or the episode has a transcript.
- Choosing Transcript the first time asks for it. While it loads, the card says so. If it fails, the card says so and offers to try again.
- Each cue shows its time as a button, its speaker where the file names one and it differs from the cue before, and its text. A cue with no time has no button.
- A time button plays the episode from that time, exactly as a timestamp in the show notes does, and is disabled in the same cases.
- Text and speakers are rendered as text. Nothing from a transcript is ever set as HTML.

### Searching a transcript

- Above the cues is a search field. With words in it, only the cues that have every word are shown, in the transcript's order, whatever the case. That is how searching a feed's episodes matches.
- Each match in a cue shown is marked. Marking splits the text into pieces of text. It builds no markup from the transcript.
- A count of matching cues is shown and announced. With none, the card says so.
- Clearing the field shows the whole transcript again. The words searched for stay while the episode's screen is open, and are forgotten when it closes.
- Time buttons work in the results as in the whole transcript.

### Deploying

- Tickets 01, 02, 06 and 07 change the backend. Merging to `main` deploys it, as usual.
- A signed iPhone build from such a commit waits for production to be that commit. That is the existing rule.
- Only ticket 05 changes Swift.

## Testing Decisions

A good test here drives TinCan as the owner would, or a handler as AppSync would, and asserts what comes out: what is on screen, what a query answers, what is stored, what is logged. It doesn't assert which function was called, or how a parser is written.

**Seams, all existing ones.**

- **The client**: the whole app, rendered over the fake data API and the fake player, as the chapters and show-notes tests are today. The fake data API gains published chapters and transcripts for an episode, a way to make either fail, and a count of how often each was asked for.
- **The iPhone app's JavaScript**: the whole app over the fake native bridge, as the iPhone playback tests are. The fake native audio gains a way to say which chapters the loaded file holds, and when.
- **The backend**: the handlers over the fake store, with HTTP faked, as the feed search tests are. The two new queries join the others in the handlers' test harness.
- **Swift**: the pure helper, in the macOS test target, as the place and recovery helpers are.

**What is tested, by ticket.**

- **Parsing a feed**: the fixtures gain items with the tags, and the tests cover an item with neither, each kind of transcript, several transcripts in every order, a missing type, an unknown type, and addresses that are relative, not `http` or `https`, or not addresses.
- **Storing**: an episode stored without the fields gains them when its feed is read again, and loses one when the tag goes. An unchanged episode is not written.
- **The one full read**: a podcast behind the reader's version is fetched in full though its server says it is unchanged, and not again after.
- **Secrecy**: the secrecy tests cover both addresses, each with a token in it. The token appears in no log line, no thrown error and no answer, when the file is found, missing, too large, too slow and not readable.
- **The shared fetch**: a file over the limit by its stated length, one that runs past the limit while read, one that never answers, and an address that isn't `http` or `https`.
- **Each parser**: a table of files in and data out. For chapters: out of order, the same start twice, the table-of-contents flag, bad pictures and links, missing titles, one chapter, not JSON. For transcripts: each format, mislabelled files, tags and character references, speakers, bad times, joining, empty files.
- **Which chapters are used**: every combination of the three sources, each arriving first, each failing, and chapters past the file's end.
- **The list, links and pictures, and the transcript**: by role and name, as the existing tests find things. Hostile content has prior art in the show-notes tests and their fixture: a link that is a script, a picture that is a script, text full of markup, all shown as text or dropped.
- **Nothing breaks**: the existing chapters, show-notes, offline and iPhone suites pass with no assertion changed. A change to one is a finding, and the pull request says why.

**Real files.** Tickets 02, 06 and 07 run their parser once over real files from at least three public feeds, and record what they found in the pull request. No file is committed. If the network can't be reached from where the agent runs, the pull request says so.

**Not tested here**: Apple's reading of a file's chapters, beyond the two small files on the macOS runner. Only the owner's iPhone shows what it does with a real episode, streamed and stored. Ticket 05 has one check for that.

## Out of Scope

- **Keeping chapters or transcripts for offline use.** They are fetched when asked for. Offline, the iPhone app has embedded chapters, and neither client has a transcript.
- **Embedded chapters on the web app.**
- **Pictures and links from embedded chapters.**
- **Chapters outside the table of contents**, including the pictures they exist to change.
- **A chapter's picture on the lock screen, in the OS media controls or in the mini player.**
- **Transcripts in now playing, and following along**: marking the cue being spoken, or scrolling to it.
- **`text/html` transcripts.**
- **Choosing a transcript's language.**
- **Finding speakers in plain text or SRT** ("Ann: ..."). Speakers come from JSON and WebVTT, which name them.
- **Searching transcripts across episodes.** Search is inside the one that is open.
- **Chapters and transcripts for an episode that isn't kept**: one found by searching a feed's older episodes.
- **Any other Podcasting 2.0 tag**: people, soundbites, value, locations.
- **Limits on fetching a feed.** The new fetch has a size limit. The existing feed fetch has none, and is left as it is.
- **Making chapters ourselves**, or transcripts, from the audio.

## Order of work

Numbered so that a blocker always comes first. A ticket can start once the tickets it names are done.

1. **01**: feeds' chapters and transcript addresses are stored, for new episodes and for those already stored. Backend only. Blocked by nothing.
2. **02**: published chapters play in now playing. Blocked by 01.
3. **03**: the list of chapters in now playing. Blocked by nothing: it works on show-notes chapters alone.
4. **04**: chapter links and pictures. Blocked by 02 and 03.
5. **05**: embedded chapters on the iPhone app. Blocked by 02, which builds the order of sources that it adds to.
6. **06**: read an episode's transcript, in JSON and WebVTT. Blocked by 01, and by 02, which builds the shared fetch.
7. **07**: transcripts in SRT and plain text. Blocked by 06.
8. **08**: search inside a transcript. Blocked by 06.

What can run side by side: 01 and 03 from the start. After 02: 04 (once 03 is done), 05 and 06. After 06: 07 and 08.

Between 06 and 07, an episode whose only transcript is SRT or plain text has its Transcript pill, and is told that the transcript couldn't be loaded. That gap closes with 07.

## Further Notes

- **Published chapters can be out of step with the file.** A publisher can send a different file each time, most likely because of its adverts: on the owner's iPhone, one episode's stream and stored copy differed by 28 seconds (ADR 2). A chapters file has one set of times. Embedded chapters belong to the very file being played. The scope puts published chapters first, and this spec keeps that. If chapter starts are heard to be off, putting embedded chapters first on the iPhone app is a change to one rule.
- **The one full read** makes one hourly run slower and busier: every feed fetched whole, and every stored episode with a chapters or transcript tag written once. Each write reaches a client that is open. The refresher has 15 minutes, and picks up where it stopped.
- **The formats**: the Podcasting 2.0 namespace documents the chapters and transcript tags and the JSON formats, at https://github.com/Podcastindex-org/podcast-namespace. Check them when writing a parser, not this spec's summary of them.
- **Glossary**: the terms under "Language" are new. `CONTEXT.md` has none of them today.
