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

**Sequential playback**:
TinCan plays the selected episode and every later episode of the same podcast in publication order, each from 0:00 regardless of listening history.

**Episode order**:
The full chronological list TinCan assembles at the start of **Sequential playback** from episodes in the **Library** and the podcast’s feed. TinCan saves older episodes missing from the library only as the **Listener** reaches them.

**Offline sequential playback**:
**Sequential playback** follows the same **Episode order** using existing downloads and stops at the first episode unavailable offline. It never downloads episodes automatically.

**Play from here**:
The action in an episode’s menu that starts **Sequential playback**. Starting from a different episode replaces that podcast’s **Sequential playback position** only after the **Listener** confirms.

**Playing in order**:
The label in Now Playing that identifies active **Sequential playback**, shown with the next episode’s title when available. If the app closes during sequential playback, the mini player reopens paused at the saved timestamp with automatic advancement intact.

**Continue listening**:
The action near the top of a podcast’s page that resumes **Sequential playback** from the displayed episode’s saved timestamp in one tap. It shows how much of the episode is left, or the timestamp if its length isn’t known.

**Sequential playback position**:
The episode and timestamp saved for each podcast during **Sequential playback** and synced across devices through the **Listener**’s **TinCan account**. Neither regular Play nor a failed attempt to load an episode moves this position.

**Clear sequential playback**:
The action in a podcast’s menu that removes its **Sequential playback position** after confirmation, preserving listening history and the **Manual queue**. If that sequence is playing, the current episode finishes and playback stops without starting the queue or restoring the cleared position.

**Next**:
During **Sequential playback**, the app, lock screen and headphone controls advance to the next episode in publication order without marking the skipped episode as played or changing the **Manual queue**.

**Skip episode**:
The equivalent of **Next** when an episode fails to load during **Sequential playback**. Playback stops at the unavailable episode until the **Listener** chooses **Retry** or **Skip episode**.

**Caught up**:
The **Listener** has finished the latest episode in **Sequential playback**, so playback stops. When the podcast releases more episodes, **Continue listening** becomes available again and starts with the first new release.

**Manual queue**:
The ordered list of episodes the **Listener** chooses with **Play next** or **Add to queue**. Regular Play follows this queue, while **Sequential playback** leaves it untouched.

**Listening state**:
One **Listener**'s position in an episode, whether they have played it and its place in their **Manual queue** if it has one. **Sequential playback** updates the episode position and marks the episode as played when it finishes, without changing its queue placement.
_Avoid_: Progress, playback state

**Listening change**:
One change the listener makes to an episode's **Listening state**, carrying the time they made it by their device's clock. It may reach the backend long after it was made.
_Avoid_: Update, save, sync event

**Playback log**:
A device's own record of what happened during playback, which the **Listener** copies out of Settings to find the cause of a fault.
_Avoid_: Debug log, diagnostics

**Prepared recording**:
An episode file prepared for one Listener, identified by recording ID, digest and object version. The worker removes confirmed ads before publication. A timing map relates the edited file to the recording the worker fetched. Older prepared recordings retain the original audio and their player-side skips.

**Timing map** (`timeline`):
The original duration and the source ranges removed from a prepared recording. It translates positions, chapter starts and timestamp links between the original and edited files.

**Ad-free marker**:
An episode label for a completed version 2 recording. It distinguishes a verified download from a recording available online. Episodes with no confirmed ads can also finish processing. The label describes processing status and cannot guarantee the detector found every ad.

**Ad break**:
One or more confirmed paid spots or standalone sponsor reads that can be removed together without crossing editorial speech. The timing map marks the removed interval in seconds from the start of the original recording.

**Play Original**:
An online episode menu action that starts the publisher’s stream from the beginning, bypassing any prepared recording or download for this play. The publisher may serve a different version on each request.

**Undo Skip**:
A temporary action that plays the skipped passage on the same recording and suppresses that break for this pass. After a closing break it can replay the finished episode and then return to the interrupted successor.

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
