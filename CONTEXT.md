# TinCan

A podcast player where each listener has a private library. Their subscriptions, queue and place in each episode follow them between their devices.

## Language

### Accounts and libraries

**TinCan account**:
A personal login that the administrator creates for one invited **Listener**. A TestFlight invitation lets the recipient install the **iPhone app** but grants no access to a **Library**.
_Avoid_: TestFlight account

**Listener**:
A person who uses TinCan with their own **TinCan account**.
_Avoid_: Owner

**Library**:
The private collection of subscriptions, saved episodes, categories, favorites, queue and **Listening state** belonging to one **Listener**. Two listeners can follow the same show and keep different episodes from it.
_Avoid_: Shared library

### Clients

**Web app**:
TinCan running in a desktop browser. Retired: its address now shows only a page saying that TinCan is the **iPhone app**, which is the only client (ADR 3).
_Avoid_: Site, desktop app, PWA

**iPhone app**:
TinCan installed on a **Listener**'s iPhone. The only client (ADR 3).
_Avoid_: Native app, mobile app, iOS app

**Installed web app**:
The **Web app** added to the iPhone's home screen. Retired, as the **Web app** is (ADR 3).
_Avoid_: PWA, home-screen app

### Listening

**Listening state**:
One **Listener**'s position in an episode, whether they have played it and its place in their queue if it has one.
_Avoid_: Progress, playback state

**Listening change**:
One change the listener makes to an episode's **Listening state**, carrying the time they made it by their device's clock. It may reach the backend long after it was made.
_Avoid_: Update, save, sync event

**Playback log**:
A device's own record of what happened during playback, which the **Listener** copies out of Settings to find the cause of a fault.
_Avoid_: Debug log, diagnostics

**Voice Boost**:
Real-time native audio processing (rumble filtering, speech-presence EQ, dynamic range compression, and peak limiting) that makes quiet voices clearer and keeps volume consistent across speakers and shows.

**Smart Speed**:
Real-time native silence shortening that detects sustained silent gaps in decoded audio and smoothly trims excess silence before playback, keeping speech at the listener's chosen speed with accurate episode timestamps.

### Chapters

**Chapter**:
A stretch of an episode with a title, from where it starts to where the next one does.

**Published chapters**:
The **Chapters** in a file that the episode's feed points to. Used before **Show-notes chapters** when an episode has both.
_Avoid_: JSON chapters, Podcasting 2.0 chapters, cloud chapters

**Embedded chapters**:
The **Chapters** held in the episode's audio file itself, which the **iPhone app** reads with native code. Used after **Published chapters** and before **Show-notes chapters**.
_Avoid_: ID3 chapters, MP4 chapters

**Show-notes chapters**:
The **Chapters** read from timestamps in the episode's show notes.

### Transcripts

**Transcript**:
The episode's words as text, in a file that its feed points to. Fetched only when asked for, and kept in memory only.

**Cue**:
A stretch of a **Transcript**, with the time it is spoken at if the file says, and who speaks it if the file says. Short **Passages** from one speaker are joined into cues of a few sentences.
_Avoid_: Caption, segment, line

**Passage**:
One piece of a **Transcript** as its file gives it, before passages are joined into **Cues**: a caption, a segment or a paragraph.

### Preview

**Podcast preview**:
A read-only view of an unsubscribed podcast fetched live from its public RSS feed, showing its description and recent episodes without adding it to the library.

**Preview episode**:
An episode listed in a **Podcast preview**. It can be read and streamed ephemerally, but has no stored **Listening state**, queue entry, download, published chapters, or transcript.
