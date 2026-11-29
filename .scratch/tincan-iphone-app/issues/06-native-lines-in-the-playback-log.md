# 06: Native lines in the playback log

**What to build:** On the iPhone app, the playback log in Settings records what native code saw, including what happened while the app was in the background, and says how the last run ended. With no Mac to attach to the phone, this log is the only evidence of a fault, so it comes before the tickets whose faults it will be needed for. (Spec: Playback log; stories 68 to 70, 72.)

**Blocked by:** 05

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** `docs/iphone/native-audio.md`, for the order in which the phone reports a lock, how little `terminate` says, and what else iOS can't tell apart. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] Native code records a line when playback starts, pauses, stalls, recovers and fails, when the app goes to the background and comes back, and when the audio session's state changes
- [x] Every line names the episode it is about, and none holds an episode's address, including inside the text of an error
- [x] Leaving and coming back are told from the app going to the background and to the foreground, not from a lock or one "active": on the owner's iPhone the lock came first, then a brief "active" (ADR 2)
- [x] The records file kept by native code has a limit on its size
- [x] Lines recorded while JavaScript was paused appear in the log, in order, with the times they happened
- [x] The log says how the last run ended: closed by the owner, ended by iOS, or crashed, as far as iOS tells
- [x] The log is read and copied from Settings exactly as now, and keeps its current limit on size
- [x] The web app's log is unchanged
- [x] Tests drive the whole app over the fake native bridge: lines native code reports appear in Settings in order
- [x] On the phone: after about two minutes locked, the copied log holds lines from the locked stretch. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. **Nothing here has been tried on a phone.** How to write a line, how to read the log, what it can say of how a run ended, and what later tickets need are in `docs/iphone/playback-log.md`.

**Not ticked**, as only the phone can show them: which lines Apple's player and audio session really cause; lines from the locked stretch reaching the log through the real plugin; what iOS says when a run ends; and the phone check. They are built. The JavaScript is tested over the fake. The numbering, the size limit, what is said of the last run, and what counts as a stall or a recovery have Swift tests. `PlaybackLog.swift`, its plugin, `CrashReports.swift` and the changes to `QueuePlayer.swift` are only compiled.

**Decided, and why**

- **One way to write a line, which can't take an address**: `PlaybackLog.shared.record`. A word that isn't written out in the code doesn't compile, and each value is of a fixed kind. Looking for addresses to take out could miss one. An error gives only its codes, and an error domain that isn't in a list of Apple's is `other`, as a domain can be any text.
- **A line's episode is the one loaded when it happened**, and not when the line is written, as another can be loaded between the two.
- **The old records file is deleted and never read.** It could hold episodes' addresses. What JavaScript had in its log before is kept, with any addresses taken out. Its line for a refused command now gives a code, and not the error's message.
- **Native code keeps its lines until JavaScript has stored them**, and JavaScript goes by their numbers, so none is lost or written twice if iOS ends the page in between. If JavaScript has nowhere to store them, they stay with native code.
- **A cause is given only if iOS gives one.** A run that ends without a word has the cause "unknown", with when it was last seen and what it was doing. "Closed from the app switcher" needs iOS to have said so as the run ended. If it says so only at the next launch, the app may already have ended, so that is a line of its own and the cause stays unknown. A crash is named only by a report from iOS, which can come much later, or never.
- **The screens' line "restored from a run iOS closed"** can't know that. On the iPhone it says `screens restored as they were left`. The web app's is as it was.
- **Active and inactive have no lines**, as they don't say that the app has left. `phone locked` and `phone unlocked` do, and don't mean that it has left either.
- **Fewer lines than the spike's records**, as the log has room for 300: no 10 s ticks, no line for each speed chosen on the slider, and no more than five failures and five tries in a row. The speed is in `playing` and `stalled`.
- **JavaScript's lines have no `session=` on the iPhone.** That is the page's audio session, and the audio isn't the page's.
- **Ticket 07's lines use the same way.** Its merge first had `String(describing:)`, which no longer compiles.

**The web build**: all 10 files are byte for byte those built from `72ed995`.

**Found while building**, each with a test unless it says otherwise: two hints at once put a line in the log twice; a refused command put its error's text in the log; and, with no test as it is in `QueuePlayer.swift`, a late report of the last episode's status would have named that episode in a line about the new one.

**Not verified**

- Whether iOS says anything when TinCan is closed from the app switcher, and when. It is the only sign that the owner closed it.
- Whether a TestFlight build gets any crash reports, and whether they can be matched to a run. Trying it would take a deliberate crash, so it wasn't.
- Which of the player's stall signs come on the phone, and in what order. The tests take them in either order.
- Session lines from a real interruption (ticket 08).
- A launch before the phone is first unlocked. Only a file that can't be read was tested, on macOS.

**For the owner to try** (a build of this branch, with Automatic Updates off; about two minutes locked is the most):

1. Play an episode, lock the phone for about two minutes, then come back and copy the playback log from Settings. It should have `native` lines from the locked stretch, such as `app to background` and `phone locked`, at the right times, and none twice. **If nothing happens while it is locked, they may all be from the start and end.** So pause and play once from the lock screen, about a minute in: those lines must be there, with that time.
2. Pause and play in the app, then copy the log. `playing` and `paused` are there, with the episode.
3. While it plays, close TinCan from the app switcher and open it again. Copy the log, and look at what it says of the last run, and whether a line about the app switcher came, and when. "Cause unknown" is a valid result. Do it again after a pause.
4. If it is easy: while an episode plays, turn airplane mode on for about a minute, then off. Look for `offline`, `online`, `stalled`, `failed` and `recovered`. A lot may have loaded already, in which case it may not stall.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Only step 4 needs the phone offline. A copied log may hold more than is needed, so keep it out of the repo, and record only what it shows. Each is one try, so say so.

### 2026-11-29: after the review of the integration branch

- **"None holds an episode's address, including inside the text of an error" wasn't met.** Ticket 05's lines about the Latest list held errors' own text, and the filter missed addresses with no `https://`. Those lines now have only fixed names and codes. A test gives such text in every field, and checks that none of it is in a line. Every other line in JavaScript already gave only a code. So the criterion is met, and stays ticked.
- `.name` in `LogLine.swift` is again only for names that Apple chooses. TinCan's own cases have a `word`, and a run's ID has a kind of its own, with a unit test. The lines are the same.
- Every refused call now has a code for the log.
- The text of the line that the iPhone's log replaces ("screens restored…") is shared with the screens, so one can't be changed without the other.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**What was tried**

- `playing`, `paused`, `app to background`, `app to foreground`, `session activated` and `output changed` all came. Lines from while the app was in the background were in the log on return, in order and with their own times. `phone unlocked` sometimes came twice, which is iOS (`native-audio.md`).
- Closed from the app switcher with nothing loaded: iOS said so within the run, and the next launch gave it as the cause. Another run ended in the background with nothing said in it. Its cause is "unknown", and iOS then gave the line "perhaps after it had ended".
- **While the phone was locked for 113 s, nothing happened that has a line.** The log has only the lock and the unlock, so it doesn't show a line written in between. The lock screen presses came after the unlock.

**Accepted without being tried:** lines for a stall, a recovery and a failure; a run closed while playing or after a pause; a crash.
