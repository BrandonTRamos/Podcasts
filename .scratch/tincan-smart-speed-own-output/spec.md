# TinCan: Smart Speed that takes the silence out

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**iPhone app**, **Listening state**, **Listening change**, **Playback log**, **Voice Boost**, **Smart Speed**, **Preview episode**).

Respects ADR 2 (native code never waits for JavaScript; audio is our own Swift around Apple's player) and ADR 3 (the **iPhone app** is the only client). It adds to ADR 2 rather than replacing it: Apple's player still fetches, decodes and seeks every file. See "Further Notes" for the ADR this spec calls for.

Replaces the Smart Speed half of `.scratch/tincan-voice-boost-and-smart-speed/spec.md`. **Voice Boost** is unchanged for the listener.

## Problem Statement

I turned **Smart Speed** on to have long pauses shortened. It has never worked on my iPhone:

- As first built, it raised the player's speed through each silence. Every change of speed cost a gap of about 0.2 s that I heard as a stutter at each pause, and the log showed that it saved no time at all (builds 33.1 to 35.1).
- An experiment then tried to take silent samples out inside Apple's player. The phone refused: the player will not hand over more audio than it is about to play (build 37.1).

So today the **Smart Speed** switch does nothing. I listen to streamed episodes at about 1.15x, usually without downloading first, and I want pauses shortened there, smoothly, without having to download anything beforehand.

## Solution

**Smart Speed** shortens a silence by leaving part of it out of what I hear, and never by changing speed. Speech before and after a shortened pause sounds exactly as it does with Smart Speed off: same speed, same pitch, no stutter, no clipped first syllable.

It works on every episode that **Voice Boost** works on: streams, stored copies and **Preview episodes**. Nothing needs to be downloaded first.

Everything else stays as it is. The position, the Lock Screen, chapters, skips, my **Listening state**, the queue moving on by itself while the phone is locked, interruptions and recovery after a network fault all behave as they do with Smart Speed off. The position always says where I am in the episode, so a shortened pause shows as the position moving on a little faster for a moment.

With Smart Speed off, playback is exactly today's, with nothing added.

How, in one paragraph: while Smart Speed is on, Apple's player is no longer what I hear. It becomes the **feed**: it fetches and decodes the file as it does now, but its own sound is silenced. Its decoded audio is copied out as it arrives, pauses are shortened in that copy, and the result is played through an output of our own at my chosen speed. Because the feed is silent, it can be sped up, slowed and paused freely to keep our output supplied, and none of that is heard.

## Language

New terms, used throughout (added to `CONTEXT.md` when built, where they are the listener's or the owner's words; the rest stay in `docs/iphone/native-audio.md`):

- **Feed**: Apple's player while Smart Speed is on. It fetches, decodes and seeks the episode's file, and is not heard.
- **Own output**: what plays the audio I hear while Smart Speed is on.
- **Heard position**: where in the episode the sound now coming out of the phone is. With Smart Speed off it is the player's position. With it on it is behind the **fed position** by what is waiting to be played.
- **Fed position**: how far into the episode the feed has given its audio.
- **Smart Speed** (new meaning for `CONTEXT.md`): native silence shortening that leaves part of each long pause out of what is heard, at the listener's chosen speed throughout.

## User Stories

### What I hear

1. As the owner, I want a long pause between sentences to be shorter with Smart Speed on, so that an episode takes less time without the speech being faster.
2. As the owner, I want speech to sound exactly the same with Smart Speed on as off, so that I can't tell it is on except by the pauses.
3. As the owner, I want no gap, stutter, click or repeated sound where a pause was shortened, so that it sounds like a tighter edit of the same recording.
4. As the owner, I want the first syllable after a shortened pause to be whole, so that no word is clipped.
5. As the owner, I want the last syllable before a shortened pause to be whole, with its natural tail, so that words don't sound cut off.
6. As the owner, I want a shortened pause to still be a pause, so that sentences don't run into one another.
7. As the owner, I want short pauses inside a sentence left alone, so that the rhythm of speech is kept.
8. As the owner, I want a longer pause to stay longer than a short one after shortening, so that emphasis still sounds like emphasis.
9. As the owner, I want quiet music, room tone and breaths under a pause handled without an audible join, so that the cut can't be heard as a change in background.
10. As the owner, I want Smart Speed to save real time, so that an hour of talk takes noticeably less than an hour at my speed.
11. As the owner, I want it to sound the same over the speaker, wired headphones, Bluetooth and CarPlay, so that I don't have to think about the output.
12. As the owner, I want Voice Boost and Smart Speed together to sound like Voice Boost alone with shorter pauses, so that I can use both.

### Streams, stored copies and previews

13. As the owner, I want Smart Speed to work on a streamed episode from the moment it starts, so that I never have to download first.
14. As the owner, I want it to work the same on a stored copy, so that a downloaded episode sounds no different.
15. As the owner, I want it to work on a **Preview episode**, so that sampling a show is the same as listening to it.
16. As the owner, I want an episode that changes from its stream to its stored copy part-way to carry on from where I was, with Smart Speed still on, so that a download finishing doesn't disturb me.
17. As the owner, I want an episode whose file can't be given to our own output (as some stream formats can't) to play normally with Smart Speed doing nothing, so that Smart Speed can never stop an episode from playing.
18. As the owner, I want a stream on a slow connection to wait and carry on as it does today, so that Smart Speed doesn't make a weak connection worse.
19. As the owner, I want Smart Speed to stop shortening pauses rather than run out of audio when the connection only just keeps up, so that saving time never causes a wait.

### The controls

20. As the owner, I want play to start sound as quickly as it does today, so that Smart Speed doesn't make the app feel slow.
21. As the owner, I want pause to stop the sound at once, so that it stops where I pressed.
22. As the owner, I want play after a pause to carry on from exactly where it stopped, with nothing repeated or skipped, so that I lose nothing.
23. As the owner, I want skipping back and forward to land where the position says, so that 10 s back is 10 s of the episode.
24. As the owner, I want dragging to a position, or choosing a chapter, to start from that place, so that moving works as it does today.
25. As the owner, I want changing speed to take effect at once without a jump in position, so that the slider feels the same.
26. As the owner, I want every speed from 0.5x to 3x to work with Smart Speed on, so that the switch never limits my speed.
27. As the owner, I want turning Smart Speed on while an episode plays to carry on from where I am after at most a brief pause, so that I can switch it on mid-episode.
28. As the owner, I want turning Smart Speed off while an episode plays to do the same, so that I can compare.
29. As the owner, I want turning it on or off while paused not to start playing, so that a switch is only a switch.
30. As the owner, I want my Smart Speed choice kept across launches and sent to native audio as it is today, so that nothing about the setting changes.
31. As the owner, I want the Lock Screen, Control Centre and headphone buttons to play, pause, skip and move exactly as today, so that I can use them without unlocking.

### Where I am

32. As the owner, I want the position in Now Playing to be where I am in the episode, so that it matches what I hear.
33. As the owner, I want the Lock Screen's elapsed time and remaining time to match Now Playing, so that the two never disagree.
34. As the owner, I want the chapter shown to be the one I am hearing, so that chapters stay right through shortened pauses.
35. As the owner, I want my **Listening state** to store where I actually stopped hearing, so that resuming, on this phone or after a reinstall, starts where I left off.
36. As the owner, I want an episode marked played when I have heard it to its end, and not earlier because the file was read ahead, so that **Listening changes** stay true.
37. As the owner, I want the episode's length to be shown as the file's length, so that Smart Speed doesn't change what an episode's duration means.
38. As the owner, I want the times in the **Playback log** to be where I was hearing, so that the log matches what I remember.

### The queue, the background and interruptions

39. As the owner, I want the next episode to start by itself when one ends while the phone is locked, with Smart Speed still on, so that a queue plays through in my pocket.
40. As the owner, I want the next episode to start only after I have heard the end of this one, so that no ending is cut short.
41. As the owner, I want playback to carry on locked and in the background for hours, so that Smart Speed is as dependable as plain playback.
42. As the owner, I want a phone call, an alarm or Siri to pause and resume playback as today, from where I was, so that interruptions cost me nothing.
43. As the owner, I want unplugging headphones or losing Bluetooth to pause as today, so that sound never comes out of the speaker by surprise.
44. As the owner, I want changing output while playing to carry on from where I was, so that connecting the car doesn't lose my place.
45. As the owner, I want a network fault mid-stream to be retried as today, carrying on from where I was hearing, so that a tunnel doesn't lose my place.
46. As the owner, I want what was already read ahead to keep playing while a fault is retried, so that a short fault isn't heard at all.
47. As the owner, I want an episode that fails for good to say so as it does today, so that Smart Speed doesn't hide a failure.
48. As the owner, I want the app closed from the app switcher, or ended by iOS, to leave my place stored as today, so that nothing is lost by a restart.

### Safety and finding faults

49. As the owner, I want Smart Speed off to use today's playback with nothing added, so that the dependable path stays untouched.
50. As the owner, I want Voice Boost alone to work as it does today, so that this change can't break it.
51. As the owner, I want one line in the **Playback log** for each stretch of playing that says what Smart Speed did (pauses shortened, time saved, how much audio was waiting, any time it ran dry), so that I can copy the log and have a fault found from it.
52. As the owner, I want the log to say when an episode could not use Smart Speed and why, so that "it did nothing" has a reason.
53. As the owner, I want the log to keep to its rules (no addresses, no error text), so that it stays safe to paste.
54. As the owner, I want battery use while playing with Smart Speed on to stay close to plain playback, so that a long walk doesn't drain the phone.
55. As the owner, I want the old speed-changing Smart Speed and the in-player experiment removed once this works, so that there is one way it works and the log has one set of fields.
56. As an agent working on this later, I want what the iPhone did at each step written in `docs/iphone/native-audio.md`, so that nothing here is guessed twice.

## Implementation Decisions

### Decided without discussion

Each is small or reversible, and is revised by the ticket that finds it wrong.

- **Smart Speed on means our own output; off means today's path.** No part of the own output exists while Smart Speed is off. Voice Boost alone keeps its tap on Apple's player as now.
- **Apple's player stays as the feed.** We do not write our own fetching, file parsing, decoding or seeking. That keeps redirects, every file format that plays today, seeking in a stream, the stored copy, fetching the next episode ahead, and failure and retry handling as they are.
- **Smart Speed never changes a speed that is heard.** The only speed our output plays at is the listener's.
- **Shortening rule** (first values, tuned by ear in the last ticket): audio is judged in 20 ms windows, silent below -40 dBFS and speech above -35 dBFS, as now. Of each silence, the first 0.15 s and the last 0.10 s are always kept. Of what lies between, one third is kept. So a pause of 0.25 s or less is untouched, one of 1 s becomes 0.5 s, and one of 4 s becomes 1.5 s. The part left out is one continuous stretch from the middle, joined with a 10 ms crossfade, so there is one join for each pause.
- **A silence longer than what is waiting is shortened as it comes**, by the same proportions, rather than waiting for its end.
- **About 8 s of audio waits to be played** when the feed can keep ahead, and at most 20 s is held.
- **The heard position is the position.** JavaScript, the Lock Screen, chapters, the stored place and the log are all given it. The fed position is internal.
- **Turning Smart Speed on or off mid-episode is treated as a move to the heard position.** A brief pause is accepted there, as the listener asked for the change.
- **The next episode's audio is not taken until this one has been heard to its end.** A short silence between episodes, as today, is accepted.

### The feed and its tap

- While Smart Speed is on, the audio processing tap on the feed copies each buffer it is given, with the time range the player reports for it and whether it starts a new stream, into a buffer shared with our own code. Then it fills its own buffer with silence, so Apple's player is heard as nothing. It asks for no more audio than it is given (the phone refused that in build 37.1).
- The tap runs on a real-time thread, so the shared buffer is made ahead of time and is written without locks, allocation or logging. One writer (the tap) and one reader.
- The tap is never the one to wait. If the shared buffer is full, the buffer it was given is not taken, that is counted, and the reader has the feed moved back to the end of what was taken. Feed pacing exists so that this doesn't happen.
- Voice Boost is no longer applied in the tap while Smart Speed is on. It is applied to the copy, after shortening (below), so that its level changes don't affect what counts as silence, as now.

### Feed pacing

- A pure policy decides, from how much audio is waiting and the listener's speed, what the feed should do: play fast, play at the listener's speed, or pause. Fast is the most the player allows for the file (2x, or more where it says it can). None of this is heard.
- The feed is paused when 8 s is waiting and started again below 4 s. Whether changing its rate is better than pausing it is for the first ticket to measure: a rate change gave no discontinuity at the tap on the owner's iPhone, and a resume is documented to start the stream again.
- When the feed starts again or says its stream starts again, it may give audio that was already taken. Audio is told apart by its time range: only what follows the end of what was last taken is kept, and the rest is counted and dropped. A jump forward that nobody asked for is logged, and playing carries on from it.
- When the listener's speed is so high that the feed can't keep ahead, pauses are shortened only while more than the low mark is waiting. Smart Speed saves less then, and never causes a wait.

### Shortening and Voice Boost

- A pure module takes the copied audio in order, with its times, and gives back the audio to be heard with a record of what was left out. It is not on a real-time thread, so it may look ahead in what is waiting, and it needs no tricks to stay real-time safe.
- It replaces the in-player experiment's trimmer and the rate path's state machine. The level measurement they use is kept.
- The Voice Boost processor is the existing one, run over the shortened audio when Voice Boost is on, reset where it is reset today.
- A move, a flush or a new episode starts it afresh. A pause does not.

### The timeline map

- A pure module records, for the audio given to our output, which stretch of the episode each stretch of output is. It answers both ways: the episode time for an output time, and the reverse.
- It is the only place that knows that output time and episode time differ. Entries behind the heard position are dropped as it moves on.

### Our own output

- Decoded audio is played with Apple's sample-buffer audio renderer and its synchronizer, at the listener's speed with the same pitch-keeping method as today, so speech at 1.15x sounds as it does now. If the first ticket finds that this can't be made dependable on the owner's iPhone, the fallback is Apple's audio engine with its time-pitch unit, behind the same interface.
- The output is asked to play, to pause, to play at a speed, and to empty itself. It says where it is in its own time, whether sound is coming out or it is waiting for audio, and when it has played the last of an episode.
- It starts once a little audio is waiting (about 0.3 s), so that play is prompt. If it runs dry while the feed is still reading, it waits and carries on by itself, and that is counted.
- If iOS empties it without being asked (as it can on an output change), it is filled again from the heard position, which is a move of the feed to there.

### The queue player

One new seam: **what is heard**. Today the queue player asks Apple's player three things that are about what the listener hears: where it is, whether it is playing or waiting, and that the file has played to its end. With Smart Speed on, our output answers those three. Everything else the queue player asks of Apple's player (is the file ready, has it failed, how much is loaded, moving it, fetching the next file) is still asked of Apple's player, as the feed.

- **Play**: the output plays, and the feed is paced. **Pause**: the output pauses at once. The feed may read on to its high mark.
- **A move** (drag, skip, chapter, a place from another device): the shared buffer, the shortener, the map and the output are emptied, the feed is moved as today, and the output starts when audio from the new place is waiting.
- **Speed**: the output's speed changes. Nothing is emptied.
- **The end**: the feed reaching the end of the file marks the last audio. The episode has ended when the output has played it. Only then does the existing end handling run (the **Listening change**, moving on, the log).
- **Moving on**: the next episode's file may still be fetched ahead by Apple's player. Its audio is taken only once the loaded episode has been heard to its end.
- **Failure and retry**: a feed that fails or stalls with audio still waiting lets that audio play. Retry loads the file again at the heard position, as a move.
- **A change to the stored copy, or Apple's player made again**: as a move to the heard position.
- **Interruptions and a lost output**: the existing decisions (pause, resume or not) are unchanged. They are applied to the output as well as the feed, and a resume is a move to the heard position if anything was emptied.
- **Smart Speed switched on or off, or an episode that can't be tapped**: entering or leaving this mode is a move to the heard position. An episode that can't be tapped plays by today's path and says so in the log once.
- The half-second tick that stores the place and tells JavaScript uses the heard position.
- The Lock Screen is given the heard position and the listener's speed, as today.

### The Playback log

- The `smart speed` line keeps its name and its place (one per stretch of playing, as it pauses or ends) and gets new fields in place of the old: pauses shortened, seconds of the episode left out, the least and most audio waiting, times the output ran dry, times the feed started again, audio dropped as already taken, times the shared buffer was full, and times the output was emptied.
- A line when an episode enters or leaves our own output, and why it couldn't if it couldn't.
- The rules of the log hold: fixed words and typed values only.

### What is removed

- The rate path: reporting silences to the queue player, the schedule that waits for the playhead, the rate policy, and the fields that measured rate changes.
- The in-player experiment: the trimmer that asked the tap's source for more, its switch, and its fields.
- Their documentation is cut down to what was measured and why each was dropped.

### JavaScript and the native bridge

- No change to the bridge's commands or to the state JavaScript is given. `position` is the heard position, `duration` the file's, `status` what is heard.
- No change to the screens. The Smart Speed switch, its storage and its sync at launch stay.

## Testing Decisions

A good test here gives audio or events in at a module's edge and checks what comes out: the samples, the times, the decisions. It doesn't look at how a module keeps its state.

**Seams:**

1. **Native Swift on macOS (`AppTests`)**, existing. All the new logic is pure Swift with no audio hardware, so it is tested here with made-up audio, as `SilenceTrimmerTests`, `SmartSpeedControllerTests`, `PlaceTests` and `InterruptionsTests` do now.
   - **Shortener**: speech is given back sample for sample. A pause at or under the kept edges is untouched. A long pause comes back at the length the rule gives, with its first and last parts as they were and the join free of a step. No sample of speech is ever left out. Two channels are cut alike. A silence longer than what is waiting is shortened as it comes. What it says was left out adds up to what is missing.
   - **Timeline map**: output time to episode time and back across cuts, at a cut, before the first entry and after the last, and after old entries are dropped.
   - **Shared buffer**: what is written is read back in order with its times, across wrap-around. Full is reported and nothing is overwritten. Audio already taken is dropped by its time range, and a jump forward is reported.
   - **Feed pacing**: the marks, the listener's speed against what the feed can do, and no shortening when too little is waiting.
   - **What is heard**: a small pure reducer for playing, waiting, paused and ended, given events from the output and the feed. The end comes only after the last audio is played. Running dry is waiting, not ended.
2. **The feed to the audio to be heard, on macOS**, new, and the one new seam. A made-up file is read through the real tap (as `AudioProcessingTapTests` does with an asset reader), into the shared buffer, through the shortener and Voice Boost, and collected in place of being played. It checks that the tap's output is silence, that what comes out is the file with its pauses shortened and its speech whole, and that the map gives each stretch its place in the file. This is the highest point that runs without a phone.
3. **The app over the fake native audio**, existing (`IphoneSmartSpeed.test.tsx` and the playback suites). Nothing changes for JavaScript, so these keep passing unchanged. They are the check that the bridge's contract didn't move.
4. **On the owner's iPhone**, existing (`docs/iphone/phone-checks.md`). What only the phone can say: that it is smooth, that time is saved, and the rest of "Further Notes: what the first ticket must measure". Every phone check is judged by the `smart speed` line as well as by ear: a build that sounded smooth has twice turned out to be doing nothing.

The queue player has no tests of its own today, and this spec doesn't add a harness for it. Its new behaviour is kept thin by putting the decisions in the pure modules above.

## Out of Scope

- **Fetching, parsing or decoding audio ourselves.** Apple's player stays the feed.
- **Stream formats that can't be tapped** (HLS): they play as today with Smart Speed doing nothing.
- **Our own output while Smart Speed is off**, or making it the only way audio plays.
- **Settings for how much is shortened**, per-show settings, or a "time saved" figure on a screen. The log has the figure.
- **No silence at all between one episode and the next.**
- **Shortening ahead of time for stored copies** (a list of cuts, or a second trimmed file). Considered and dropped: it would only ever help downloaded episodes.
- **Syncing the setting through the backend.**
- **Changes to Voice Boost's sound.**

## Further Notes

### What the phone has already said (all in `docs/iphone/native-audio.md`)

- A rate change on Apple's player costs about 0.2 s and is heard, with `player.rate` and with `playImmediately(atRate:)` alike (builds 33.1 to 35.1).
- A rate change gave no discontinuity at the tap (build 33.1, `rereads=0`).
- The tap reads ahead of the playhead by 0.4 to 1.0 s, depending on the output (builds 33.1 to 35.1).
- The tap is given 4096 frames at a time on a stream (build 37.1).
- Asking the tap's source for more audio than it was given is refused: what comes back doesn't follow on (build 37.1, and the same on a Mac).

### What the first ticket must measure on the owner's iPhone

This design rests on things nobody here has run. The first ticket is a spike that plays an episode through the silent feed and our own output with no shortening at all, and reads the answers from the log:

1. Is the tap still given audio, without breaks, when it fills its buffer with silence, for a long stretch with the phone locked?
2. Is the tap given audio faster when the feed plays faster, up to 2x, and is that audio continuous by its time ranges?
3. What does a pause and resume of the feed give again, and is it told apart by its time range as assumed?
4. Does our output play smoothly at 1.15x, locked, over the speaker and over Bluetooth, with the Lock Screen's controls working?
5. Do a silent Apple player and our output live together through a call, an alarm and a change of output?
6. What does it cost in battery over a long listen, roughly?

If 1 or 2 fails, this design fails, and what is left is a player that fetches and decodes for itself, which is a much larger piece of work and a new spec. If only 4 fails, the fallback output is tried before anything else changes.

### An ADR is called for

Once the first ticket has its answers, record the decision as ADR 4: with Smart Speed on, the listener hears our own output, and Apple's player is a silent feed. It is hard to reverse (the queue player comes to depend on "what is heard"), surprising without context (a player that plays silence), and a real trade-off (against rate changes, in-player trimming, trimming ahead of time for stored copies, and a player of our own, all tried or weighed in the conversation that led here).

### Suggested order of work

Tickets go under `.scratch/tincan-smart-speed-own-output/issues/`.

1. **Spike on the phone**: the silent feed and our own output, no shortening, with the measurements above. Smart Speed's switch selects it. Ends with a phone check, and with ADR 4 or with this spec set aside.
2. **The pure modules**: shortener, timeline map, shared buffer, feed pacing and what is heard, with their macOS tests and the feed-to-heard-audio test.
3. **Shortening, end to end**: the modules joined to the spike. Play, pause, moves, speed, the end of an episode, the heard position everywhere, and the new `smart speed` line. Ends with a phone check for smoothness and time saved.
4. **Everything that interrupts**: interruptions, output changes, failures and retries, the change to a stored copy, moving on through the queue while locked, switching Smart Speed on and off mid-episode, and episodes that can't be tapped. Ends with a phone check.
5. **Clearing out**: remove the rate path and the in-player experiment, cut their documentation down to what was learned, update `CONTEXT.md`'s **Smart Speed**, and tune the shortening rule by ear with the owner.

### Other notes

- Every new Swift file goes into the Xcode project in the four places, and files that macOS tests compile stay free of UIKit, Capacitor and the audio session.
- There is no Swift compiler on the development machine. GitHub's runners are the only build, and a phone check costs the owner a TestFlight install, so each ticket should put as much as it can behind the macOS tests before it asks for one.
- Memory: 20 s of two-channel audio at 44.1 kHz is about 7 MB.
