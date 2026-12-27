# Regression audit through PR 316

**155 of 170 current failure scenarios (91.2%)** produced a failing check when challenged. The target was 90%. This measures the detection of representative faults. It cannot predict the percentage of future incidents prevented.

Reviewed all 744 commits reachable from [d304416](https://github.com/BrandonTRamos/Podcasts/commit/d304416f3c8d152e03bb742e01c5ec127a8be269), including the 178 first-parent entries, all 316 PR descriptions and available review discussions, and 164 local issue files. The [local tracker](agents/issue-tracker.md), [decisions](adr) and [iPhone evidence](iphone/README.md#evidence) distinguish observed symptoms, suspected causes and changes of policy.

## Counting and limitations

A row represents a distinct failure that can still happen in the current app, its delivery pipeline or its tests. A PR can repair several independent failures. Repeated reports, attempted fixes for the same symptom, multiple test permutations and repeated runs of the same probe count once. The rows include defects found during integration and review. They are not a count of customer incidents. The PR column locates the fix, integration or report.

For each credited row I reintroduced the behavior in a disposable copy, broke the relevant input, or delivered the bad event order to a real boundary. I required a failure for the intended reason and a passing control. Most probes are small changes to present code, since historical checkouts often predate the current interfaces or the test itself. A missing tool, an unrelated build error or a passing test on clean code alone earns no credit. A proven defense against one mechanism does not establish the root cause of a specific phone report.

| Area | Existing | Added or strengthened | Unproved | Total |
| --- | ---: | ---: | ---: | ---: |
| [Build and distribution](#build-and-distribution) | 11 | 4 | 0 | 15 |
| [Accounts and libraries](#accounts-and-libraries) | 23 | 5 | 1 | 29 |
| [Navigation and rendering](#navigation-and-rendering) | 10 | 10 | 3 | 23 |
| [Playback, downloads and listening changes](#playback-downloads-and-listening-changes) | 29 | 8 | 1 | 38 |
| [Books and sequential playback](#books-and-sequential-playback) | 21 | 2 | 0 | 23 |
| [Streaming and prepared audio](#streaming-and-prepared-audio) | 27 | 5 | 10 | 42 |
| **Total** | **121** | **34** | **15** | **170** |

- **Existing** means a check already in the tree rejected the fault. **Added** means the proof uses new or strengthened coverage. Some of those faults also had partial coverage. This is not a measurement of what every historical CI runner would have done.
- **Apple** means an Apple-platform test or fixture covers the area, but I could not verify a failing counterexample here. **Open** means I could not demonstrate detection. Both count as misses.
- The client probes used synthetic accounts, in-memory services and the real adapters where indicated. The WebKit checks used an offline build with simulated insets. The worker and storage checks used local services. The date tests include a change of time zone without restarting.
- Native probes used selected XCTest cases with a temporary Swift 6.2 Linux harness. Where needed I substituted Linux networking, Swift Crypto, file metadata, a fixture loader and stand-ins for Apple-only APIs. The official native checks still compile the iPhone target and run the macOS test target. A result here is not a physical device listening test.

## How to repeat a challenge

Run the [checks](tests.md#full-checks) on a clean revision. In a disposable copy restore one faulty decision, leaving the assertions intact. Run the narrow suite, verify the symptom and restore the code. For example, allow a second write to the same episode while the first is held and run `npm test -- src/listeningWrites.test.ts`. The second write must not reach the backend ahead of the first. For a browser example, allow displacement on podcast covers and run `npm run test:phone -- -g 'still paints'`. A blank cover can still have correct layout and hit targets.

The history table is a record of this audit. CI checks behavior, types, test discovery and build inputs without matching source text against a past revision or enforcing a fixed test count. For a new regression add the smallest check that fails on the bad behavior and run the control. Keep the ordering, data shape or boundary condition that exposed it.

## Build and distribution

| PR | Earlier failure | What the check exercises | Evidence |
| --- | --- | --- | --- |
| [#1][p1] | npm install dropped four transitive entries | Clean npm ci and lockfile comparison | Existing |
| [#76][p76] | A backend-only push could sign against an old deploy | deployed rejects a marker with a different backend tree | Existing |
| [#76][p76] | A CDN could return a new marker beside an older configuration | deployed rejects the mismatched hash | Existing |
| [#77][p77] | Distribution setup rejected a valid issuer because of a vendor extension | `setup.test.sh` checks a valid chain and rejects a different signing key with the same issuer name | Added |
| [#96][p96] | The Node upgrade missed raw Lambda resources | runtime synthesizes a raw function and checks the runtime | Existing |
| [#101][p101] | A ticket build opened white because production lacked Episode.transcriptKind | deployed checks the app’s selected fields before signing | Added |
| [#199][p199] | An unsupported group filter broke verification after a lost response | release simulates the Apple relationship query | Existing |
| [#221][p221] | A successfully uploaded build timed out during processing | release accepts processing through the deadline without a second upload | Existing |
| [#223][p223] | Linux counted a terminated orphan as live | upload distinguishes zombie, live and reaped helpers | Existing |
| [#224][p224] | Tooling and client-only changes requested costly Mac jobs | `needsRelease` checks native routing separately from packaging and signing | Existing |
| [#226][p226] | The group-side assignment returned 404 | release requires the build-side write and exact read-back | Existing |
| [#278][p278] | CI skipped media fixtures when FFmpeg was missing | The full-suite reporter rejects skipped cases, including synthesized speech | Added |
| [#293][p293] | The remote test Mac could not read fixtures from the checkout | `nativeProject` follows both resource references into the `AppTests` target | Added |
| [#301][p301] | A worker-only push requested an iPhone release | `needsRelease` excludes worker code while preserving pilot test inputs | Existing |
| [#302][p302] | Release comparisons could miss a change after a skipped or failed run | `releaseInputs` compares with the last verified upload across skips and failures | Existing |

## Accounts and libraries

| PR | Earlier failure | What the check exercises | Evidence |
| --- | --- | --- | --- |
| [#1][p1] | A stale Amplify session blocked the next sign-in | `configureAmplify` signs in twice through the live adapter and a fake Cognito service | Added |
| [#4][p4] | Encoded private feed addresses could appear in error logs | `feedUrlSecrecy` checks encoded URLs on a failed write | Existing |
| [#10][p10] | The directory listed the same feed twice | `searchPodcasts` uses duplicate directory results | Existing |
| [#12][p12] | A blank podcast ID could remove the unsubscribe filter | unsubscribe requires rejection before reads and deletes | Existing |
| [#12][p12] | The import screen could read an oversized OPML file | `OpmlImport` rejects it before reading | Existing |
| [#14][p14] | The refresh deadline test mixed wall time with explicit clock steps | Oxlint rejects automatic fake-clock advancement | Added |
| [#79][p79] | Unreadable Keychain data looked like a sign-out | `IphoneSession` starts with the first read blocked | Existing |
| [#79][p79] | A slow Keychain read restored credentials after logout | `IphoneSession` delivers the old read last | Existing |
| [#79][p79] | A pending save could undo a sign-out | `IphoneSession` exercises a failed sign-out and a late renewal | Existing |
| [#89][p89] | Latest copied arbitrary provider errors into the playback log | `latestLog` checks code-only output with synthetic sensitive data | Existing |
| [#91][p91] | Unused identity pool calls throttled an online refresh | `configureAmplify` refreshes 30 feeds with a rate-limited stand-in | Existing |
| [#108][p108] | Now Playing lost the transcript action | `Transcript` opens notes from Now Playing | Existing |
| [#116][p116] | An untitled feed overwrote its directory title | `previewPodcast` parses a feed without a title | Existing |
| [#182][p182] | A partial refresh replaced the complete saved list | `PodcastEpisodes` leaves the screen mid-refresh and reopens after an error | Existing |
| [#182][p182] | A late page could overwrite live changes | `PodcastEpisodes` delivers edits and deletions during pagination | Existing |
| [#182][p182] | A late page could continue a refresh after Back | `PodcastEpisodes` closes the observer before resolving a page with a continuation | Added |
| [#197][p197] | A replacement login retained the outgoing journals | `IphoneSession` checks both journals before opening the next library | Existing |
| [#197][p197] | A reused delivery URL returned a cached file size on macOS | `DownloadStoreTests` now uses a fresh URL per delivery and checks the adopted audio. Linux does not reproduce that metadata cache | Apple |
| [#197][p197] | A valid session missed adoption on reconnect | `App` starts an offline upgrade with unexpired credentials | Existing |
| [#197][p197] | A late adoption answer could be accepted after replacement | `AccountSwitching` switches identities during the receipt request | Added |
| [#197][p197] | Legacy player settings bypassed device storage | `App` separates browser and device preferences. `listeningWrites` now also rejects stale callbacks | Existing |
| [#244][p244] | The later-launch fixture could inspect results before pending changes finished | `App` holds both saves until navigation, then verifies both episode IDs after reverse delivery | Added |
| [#197][p197] | A replaced download command reported an ordinary storage error | `DownloadStoreTests` distinguishes replacement, no space and unavailability | Existing |
| [#215][p215] | A second sign-in could overlap a pending challenge | `IphoneSession` cancels setup and submits another sign-in | Existing |
| [#215][p215] | An abandoned challenge could complete for the wrong attempt | `IphoneSession` returns a late success after cancellation | Existing |
| [#215][p215] | Blocked session storage could interrupt a successful login | `IphoneSession` blocks storage for both sign-in paths | Existing |
| [#215][p215] | A revoked session could resume sync on relaunch | `IphoneSession` reopens after a credential refusal | Existing |
| [#215][p215] | A lost response followed by a rejected retry gave misleading recovery guidance | `IphoneSession` exercises an expired reset code after a lost reply | Existing |
| [#220][p220] | Expired setup tokens leaked a warning into a later launch | `IphoneSession` checks zero setup renewals, one renewal and persistence across retries | Existing |

## Navigation and rendering

| PR | Earlier failure | What the check exercises | Evidence |
| --- | --- | --- | --- |
| [#30][p30] | The tab bar ran under the rounded corners | WebKit checks viewport coverage and the home inset | Added |
| [#38][p38] | The active tab and its highlight no longer lined up | WebKit moves to Downloads and compares centers | Added |
| [#54][p54] | Splash dismissal was scheduled after a paint | `Splash` observes the first React commit before passive effects | Added |
| [#61][p61] | Narrow screens left insufficient space for the category control | WebKit checks the open details sheet and the picker’s hit target | Added |
| [#65][p65] | A compact phone could lose the last quick filter | WebKit reaches and selects the final filter with no page-level horizontal scroll | Added |
| [#67][p67] | An inflexible cover pushed controls off short screens | WebKit checks actual control bounds and hit targets at 375 × 667 | Added |
| [#180][p180] | Book chapter titles crowded the time columns | WebKit opens Chapters with a long title and checks wrapping and reachability | Added |
| [#218][p218] | Fixed controls intercepted the final episode’s actions | WebKit hit-tests every menu item with and without a mini player | Added |
| [#235][p235] | The clock and Settings covered the offline notice | WebKit checks the simulated status inset and gear bounds | Added |
| [#237][p237] | Returning to a loading list reset the scroll position | `ReturnToPlace` and WebKit compare the same row before and after navigation | Existing |
| [#237][p237] | WebKit scroll anchoring could shift the page slightly during animation | The animated return check passes, but restoring automatic anchoring alone did not reliably reproduce the shift | Open |
| [#242][p242] | Menus for different episodes had indistinguishable names | `EpisodeRows` checks the action and group names across lists | Existing |
| [#242][p242] | A resting finger could reopen a swipe after dismissal | `QueueSwipe` moves that finger after a list change | Existing |
| [#242][p242] | A later insert moved a shorter list after restoration should have ended | `ReturnToPlace` inserts after loading completes | Existing |
| [#268][p268] | A changed book recording could still resume | `BookSwipe` offers deletion for a stale interrupted copy | Existing |
| [#268][p268] | A book no longer downloadable could still retry | `BookSwipe` checks failed and interrupted copies | Existing |
| [#268][p268] | Book details used an abbreviated name on controls | `AudiobookList` checks the full accessible name and cover in the dialog | Existing |
| [#268][p268] | The lifetime of a cover pixel buffer could end during a read | A passing crop test cannot establish detection of every invalid lifetime | Open |
| [#268][p268] | JPEG color bleed remained along trimmed cover edges | `AudiobookshelfTests` exercises synthetic cover bars, including cached images | Apple |
| [#299][p299] | WebKit painted blank library rows near the tab bar | `glassRim` already excludes the list and parents. WebKit now samples rendered cover pixels too | Existing |
| [#308][p308] | The local day heading and formatted date could disagree | `LatestDays` restores the evening fixture and changes zones while hidden | Added |
| [#308][p308] | A browser-handled hold could click the menu it opened | `EpisodeRows` delivers a context menu and a release click | Existing |
| [#314][p314] | Failed artwork showed the browser’s broken image | `Backdrop` dispatches a cover error and checks the fallback | Existing |

## Playback, downloads and listening changes

| PR | Earlier failure | What the check exercises | Evidence |
| --- | --- | --- | --- |
| [#14][p14] | Concurrent writes let a newer queue edit erase an earlier listening position | `listeningWrites` releases held writes newest first and checks progress on two episodes | Added |
| [#15][p15] | A download requested during cancellation could reuse a disappearing file | `IphoneDownloadManagement` removes and immediately requests the same episode | Existing |
| [#68][p68] | Returning from suspension lost the visible screen | `Background` relaunches after hiding the page | Existing |
| [#68][p68] | The hidden page redrew time and returned stale | `Background` advances native playback while hidden, then resumes | Existing |
| [#68][p68] | A return from the background could display an old position without a new player event | `Background` resumes without another device changing the queue | Added |
| [#71][p71] | Tapping Play looked like playback before audio advanced | `Playback` exercises a waiting engine and the first actual position | Existing |
| [#74][p74] | A sign-out could retain download state in the next session | `SigningBackIn` tests a fresh transfer and delayed unsubscribe | Existing |
| [#79][p79] | The old item’s position was assigned to a refused load | `IphonePlayback` rejects a load while the previous item is still playing | Existing |
| [#79][p79] | Seeking a failed episode saved an unheard position | `QueuePlayerTests` fails a load, seeks, backgrounds and reopens the journal | Added |
| [#79][p79] | Replacing a file mid-seek left the new one stuck | `PlaceTests` replaces the file during a move | Existing |
| [#79][p79] | A Swift exclusive-access conflict could stop the player | The affected storage layout changed. No isolated replay established that a runtime conflict would be detected | Open |
| [#79][p79] | A quick pause and play could look like an unsolicited system pause | `PlaybackEventsTests` pairs a stale pause notification with a nonzero engine rate | Added |
| [#79][p79] | A failing player reporting zero lost the last place | `PlaceTests` rejects a spurious jump to the start | Existing |
| [#79][p79] | Playing again at the end ended immediately | `QueuePlayerTests` replays after completion | Existing |
| [#79][p79] | A pause just before failure could cause an automatic restart | `QueuePlayerTests` orders the system pause, explicit pause, failure and reconnect | Added |
| [#79][p79] | A real network drop exhausted the bad-file retry limit | `RecoveryTests` checks consecutive network failures | Existing |
| [#79][p79] | An interrupted wait could start playback after cancellation | `InterruptionsTests` delivers superseded wait completions | Existing |
| [#79][p79] | A late change overwrote a newer pending edit | `Offline` inserts a change with an earlier device time | Existing |
| [#79][p79] | Delayed pause reporting could redate an old position | `PlaceTests` separates the time heard from the time reported | Existing |
| [#79][p79] | A pre-suspension read moved playback back | `IphoneListening` completes the old read before and after the page appears | Existing |
| [#79][p79] | An outdated read restored an earlier queue position | `IphoneQueue` delivers stale native storage after suspension | Existing |
| [#79][p79] | The app could acknowledge a change before the backend answered | `IphoneFinished` withholds the answer and checks durable replay | Existing |
| [#79][p79] | A later place beat the removal of a taken queue item | `IphoneQueue` replays changes made while the page was asleep in device order | Existing |
| [#79][p79] | An old queue reintroduced an item native playback already took | `UpcomingQueueTests` replays a stale queue after Next | Existing |
| [#79][p79] | An end after moving could incorrectly advance or leave playback paused | `PlaceTests` orders an end and a move by the time they occurred | Existing |
| [#79][p79] | A stored copy’s failure was mistaken for lost connectivity | `EpisodeSourceTests` distinguishes local and network failures offline | Existing |
| [#79][p79] | A download restarted during removal | `IphoneDownloadManagement` reconnects during cancellation | Existing |
| [#79][p79] | Relaunch resumed a transfer before background reports arrived | `IphoneDownloadManagement` holds the system’s settlement signal | Existing |
| [#126][p126] | The restart-once test read before the native report | `IphoneDownloadManagement` holds the report through launch, then checks both attempt counts | Added |
| [#79][p79] | A completed transfer was lost while its records were unreadable | `DownloadStoreTests` restores the records after delivery | Existing |
| [#79][p79] | Recovery deleted the only usable copy while replacing it | `DownloadStoreTests` keeps the old audio until its replacement finishes | Existing |
| [#79][p79] | A position beyond a shorter recording could falsely finish it | `PlaceTests` fits the position to the available file | Existing |
| [#89][p89] | An older window could still command the surviving player | `AudioCommandsTests` replaces a window and sends an obsolete command | Existing |
| [#89][p89] | Late episode commands acted on the next recording | `AudioCommandsTests` addresses the previous item after an advance | Existing |
| [#89][p89] | A page without its queue could clear the native queue | `IphoneQueue` relaunches offline before finding a saved queue | Existing |
| [#89][p89] | Skipping discarded a prefetched successor | `QueuePlayerTests` observes promotion, saved position and a late end after locked Next | Added |
| [#89][p89] | A known pause at an end could play the successor | `QueuePlayerTests` checks the paused successor until explicit Play | Added |
| [#89][p89] | Pause could be lost if native audio had just advanced | `IphoneQueue` holds the report while Pause crosses the bridge | Existing |

## Books and sequential playback

| PR | Earlier failure | What the check exercises | Evidence |
| --- | --- | --- | --- |
| [#173][p173] | Scrubbing a chapter saved chapter-relative seconds | `Audiobooks` checks the absolute position and a relaunch | Existing |
| [#179][p179] | Book playback gave up on a recoverable network failure | `QueuePlayerTests` checks retry bounds, cancellation and terminal failures | Existing |
| [#179][p179] | Definitive session loss could leave a private shelf at startup | `Audiobooks` keeps the prior page hidden until relaunch and restores the unsent place after sign-in | Added |
| [#179][p179] | An evicted book restored the previous podcast | `Audiobooks` injects the stale saved episode after opening a book | Added |
| [#180][p180] | An empty reply from Capacitor blanked Audiobooks | `capacitorBooks` passes the actual omitted-array wire shapes through the adapter and app | Existing |
| [#179][p179] | Reconnect discarded cached titles and covers on a transient failure | `AudiobookshelfTests` varies server, library and listener identity | Existing |
| [#179][p179] | Concurrent refresh hid an expired cover authorization | `AudiobookshelfTests` and `Audiobooks` deliver renewal refusal before the catalog response | Existing |
| [#179][p179] | A replaced page could finish an old server login | `AudiobookshelfTests` cancels before the picker returns | Existing |
| [#179][p179] | Concurrent cover reads could stall or reorder a disconnect | `AudiobookshelfTests` holds a cover open while issuing two ordered commands | Existing |
| [#205][p205] | Clearing a waiting load left a pending Retry active | `QueuePlayerTests` clears a wait then delivers the late result | Existing |
| [#218][p218] | A delayed archive start replaced a locked Next | `IphoneSequence` and `QueuePlayerTests` suppress page events and check the selection on arrival | Existing |
| [#218][p218] | Continue rewound a newer native selection | `IphoneSequence` holds the journal while a second control advances | Existing |
| [#218][p218] | An inactive remote clear could be undone by a pending replacement | `IphoneSequence` clears during lookup | Existing |
| [#218][p218] | A failed seek could save the requested time instead of the confirmed one | `QueuePlayerTests` retries a blocked seek without media | Existing |
| [#218][p218] | A replacement on another device could race an active confirmed start | `QueuePlayerTests` and `IphoneSequence` check a detached selection even with the same episode ID | Existing |
| [#218][p218] | Removing a prefetched file left it open | `QueuePlayerTests` removes the next copy while paused | Existing |
| [#218][p218] | A partial subscription list looked like a deletion | `PodcastEpisodes` holds the final sync page | Existing |
| [#218][p218] | Re-following a show could adopt another subscription’s checkpoint | `IphoneSequence` replaces a subscription across cache loss | Existing |
| [#218][p218] | One failed keep blocked a later save or Clear | `IphoneArchive` retries the old keep after clearing a newer checkpoint | Existing |
| [#218][p218] | Cold launch with a missing order cued the wrong episode | `IphoneArchive` loses the order write while locked | Existing |
| [#218][p218] | A fresh install with a broken archive lost recovery controls | `IphoneSequence` checks Continue, Retry and Clear | Existing |
| [#218][p218] | An early chapter answer survived a delayed keep | `IphoneArchive` restores chapter navigation on the open player | Existing |
| [#218][p218] | A broken continuation discarded verified Search and Add matches | archive keeps first-page matches while refusing incomplete ordering | Existing |

## Streaming and prepared audio

| PR | Earlier failure | What the check exercises | Evidence |
| --- | --- | --- | --- |
| [#150][p150] | A failed tap setup could be silent or misreported | `AudioProcessingTapTests` checks missing audio and `SampleBufferPlaybackEngineTests` checks failure categories | Apple |
| [#150][p150] | Quiet speech missed the requested gain | `VoiceBoostProcessorTests` and `SampleBufferPlaybackEngineTests` measure samples with processing on and off | Apple |
| [#161][p161] | Asynchronous refill raced a test of the output queue | `SampleBufferPlaybackEngineTests` waits for the requested output | Apple |
| [#161][p161] | A forward seek and rewind could strand a gap in the byte cache | `ProgressiveHTTPByteSourceTests` checks the missing middle and real EOF | Existing |
| [#161][p161] | Unoptimized M4A tail retrieval could loop on an error | `StreamingSmartSpeedPipelineTests` exercises failed tail requests | Existing |
| [#161][p161] | A trailing ID3 tag caused false fallback after a range seek | `StreamingSmartSpeedPipelineTests` completes through ID3v1 | Apple |
| [#161][p161] | A Voice Boost toggle sought a stream that did not support ranges | `StreamingSmartSpeedPipelineTests` toggles during sequential delivery | Apple |
| [#161][p161] | An unbuffered seek failed to report waiting or resume | `StreamingSmartSpeedPipelineTests` holds the requested range | Apple |
| [#161][p161] | Replay after EOF could use deleted cache files | `StreamingSmartSpeedPipelineTests` checks cleanup and replay | Apple |
| [#165][p165] | The sample-buffer engine advanced in total silence | `SampleBufferPlaybackEngineTests` feeds interleaved mono and stereo to a live Apple renderer and verifies per-frame byte sizes | Apple |
| [#174][p174] | A rejected range transfer kept running | `BookStreamTests` and the partial HTTP fixture check cancellation and retained position | Added |
| [#174][p174] | An interrupted range could replay its prefix or drop a byte | `BookStreamTests` separates loss before and after the first byte | Existing |
| [#278][p278] | A completed prefix could be paired with an earlier empty read at startup | `StreamingSmartSpeedPipelineTests` finishes between poll steps | Apple |
| [#278][p278] | 44.1 kHz closing breaks could play in full due to rounding | `AdBreakOutputTests` checks exact decoded EOF against the manifest | Existing |
| [#278][p278] | A fresh opening break was abandoned at the first delayed read | `AdBreakOutputTests` waits across delayed ranges | Existing |
| [#278][p278] | Opening timeout elapsed while paused | `AdBreakOutputTests` pauses before the first range | Existing |
| [#278][p278] | Long throttling exhausted the queued episode’s retries | The local worker simulates seven hours of provider limits | Existing |
| [#278][p278] | One publisher returning 429 blocked unrelated jobs | The local worker drives two shows through a persistent limit | Existing |
| [#278][p278] | A gate read error looked like revocation | `configureAmplify` distinguishes an unavailable answer from denial | Existing |
| [#278][p278] | Replaced pages and listeners could receive success for ignored audio settings | `AudioCommandsTests` checks the authorization result and `AccountSwitching` checks both bridge calls | Added |
| [#278][p278] | Trailing Undo could redate completion or consume the successor again | `QueuePlayerTests` exercises re-entry after completion with a successor and while caught up | Existing |
| [#278][p278] | Valid multiply tagged MP3s were rejected | The local worker tries multiple tags, padding and a v2.4 footer | Existing |
| [#278][p278] | Overlapping clips could lose a split sponsor read | candidates stitches only complementary edges | Existing |
| [#278][p278] | A declined prepared download left Resume without an explanation | `IphoneDownloads` verifies the explanation and retry action | Existing |
| [#278][p278] | MP3 encoder delay misaligned the worker and player timelines | `StreamingSmartSpeedPipelineTests` checks padding and frame count against a tagged fixture | Existing |
| [#278][p278] | A decodable prefix could mask a truncated MP3 | analysis uses metadata longer than the missing tail and verifies rejection before analysis | Added |
| [#288][p288] | A corrected manifest could invalidate a pinned stream | Local storage exercises both original and corrected renewal pins | Existing |
| [#289][p289] | Explicit nulls made an initial lookup look like a renewal | Local storage checks all 27 omitted, null and populated combinations, including partial renewal denial | Existing |
| [#290][p290] | Estimated MP3 positions were unsafe for cuts | `StreamingSmartSpeedPipelineTests` compares exact offsets with bitrate estimates | Existing |
| [#290][p290] | Rewinding to the exact audio origin left cuts disabled | `StreamingSmartSpeedPipelineTests` distinguishes frame zero from an estimated nonzero time | Existing |
| [#290][p290] | After a network timeout, seeking into the prefix could strand playback | `ProgressiveHTTPByteSourceTests` restarts at the first gap and leaves denials terminal | Existing |
| [#290][p290] | An early MP3 resume could fall back to an approximate seek before a break | `StreamingSmartSpeedPipelineTests` checks both sides of the time and break boundaries | Added |
| [#290][p290] | A late skip preference missed the early MP3 resume | `StreamingSmartSpeedPipelineTests` enables cuts after opening the exact source | Apple |
| [#290][p290] | A brief missing range lost a midroll even with buffered speech | `AdBreakOutputTests` holds the next block and verifies both speech markers | Existing |
| [#291][p291] | Two nearby cuts lost the second break at startup | `AdBreakOutputTests` checks one shared deadline and the intervening audio | Existing |
| [#292][p292] | An attached disclosure could be left behind under the whole-spot rule | analysis checks the worker instruction, and boundaries replays synthetic speech through the cut | Added |
| [#295][p295] | Short gaps left audible fragments between adjacent spots | candidates and `AdBreakOutputTests` check the legacy and current grouping paths | Existing |
| [#295][p295] | Grouping could consume a short editorial pause | candidates preserves overlapping editorial labels | Existing |
| [#295][p295] | Long stereo breaks exceeded the memory available for rollback | `AdBreakOutputTests` exhausts memory and compares every frame on timeout | Existing |
| [#296][p296] | A changed file identity marked intact audio lost after an update | `DownloadStoreTests` reopens replaced bytes and checks the whole file before accepting the receipt | Existing |
| [#296][p296] | Deep MP3 resumes disabled cuts because the position was an estimate | `StreamingSmartSpeedPipelineTests` checks indexed frame and byte anchors against bounds | Existing |
| [#301][p301] | An ad continuing to the true recording end was left unresolved | candidates distinguishes the final sample from an interior window edge | Existing |

## Other historical findings

These cases were reviewed separately. Retired implementations have no executable counterpart in the current client. A test for replacement behavior is credited above only where the same failure can recur.

| Reference | Disposition |
| --- | --- |
| [#13][p13], [#17][p17], [#18][p18] | Browser file storage, staging blocked downloads, CORS, old staging links and Safari’s move signature went away with the web client. Native interruption, cancellation and recovery have their own checks. |
| [#26][p26], [#45][p45], [#56][p56], [#68][p68], [#71][p71] | Browser audio session ownership, the dropped deployment-banner event, service worker fallback, HTML audio stalls, preload and hidden-page retries were retired under [ADR 2](adr/0002-iphone-app-is-a-shell-with-our-own-native-audio.md) and [ADR 3](adr/0003-the-iphone-app-is-the-only-client.md). |
| [#76][p76], [#119][p119], [#127][p127], [#136][p136] | The spike’s lock timing report, copying browser tokens and the old web-only player are gone. The owner accepted different native failure and resume behavior. Current tests still exercise the shared background, offline and sign-in paths that were initially mistaken for duplicates. |
| [#152][p152] through [#157][p157] | The rate-switching dropouts, a smooth run with zero boosts, the shorter-margin regression, extra pulls without source advancement and floating-point assertions belonged to retired Smart Speed experiments. The replacement engine has separate sample and timeline tests. |
| [#79][p79], [#150][p150], [#161][p161], [#228][p228], [#287][p287] | Transient compile failures were already stopped by the compiler. Examples include property inference, tuple labels, SDK imports, Core Media signatures, actor isolation, Equatable synthesis and optional manifest comparisons. Keep both the unsigned build and Swift tests. These failures earn no extra points. |
| [#145][p145], [#221][p221], [#224][p224], [#293][p293] | Runner acquisition, provider outages, quota and actual Apple processing time are external. The repository can bound retries, validate responses and route changes. It cannot guarantee capacity or delivery. |
| [#25][p25], [#33][p33], [#48][p48], [#116][p116], [#288][p288], [#308][p308] | Changes in product rules and taste, such as what qualifies as new, preferred drag feel, which part of a row plays, and the confidence threshold itself are not scored as failures of the earlier requirements. Current tests use the current rules. |

[p1]: https://github.com/BrandonTRamos/Podcasts/pull/1
[p4]: https://github.com/BrandonTRamos/Podcasts/pull/4
[p10]: https://github.com/BrandonTRamos/Podcasts/pull/10
[p12]: https://github.com/BrandonTRamos/Podcasts/pull/12
[p13]: https://github.com/BrandonTRamos/Podcasts/pull/13
[p14]: https://github.com/BrandonTRamos/Podcasts/pull/14
[p15]: https://github.com/BrandonTRamos/Podcasts/pull/15
[p17]: https://github.com/BrandonTRamos/Podcasts/pull/17
[p18]: https://github.com/BrandonTRamos/Podcasts/pull/18
[p25]: https://github.com/BrandonTRamos/Podcasts/pull/25
[p26]: https://github.com/BrandonTRamos/Podcasts/pull/26
[p30]: https://github.com/BrandonTRamos/Podcasts/pull/30
[p33]: https://github.com/BrandonTRamos/Podcasts/pull/33
[p38]: https://github.com/BrandonTRamos/Podcasts/pull/38
[p45]: https://github.com/BrandonTRamos/Podcasts/pull/45
[p48]: https://github.com/BrandonTRamos/Podcasts/pull/48
[p54]: https://github.com/BrandonTRamos/Podcasts/pull/54
[p56]: https://github.com/BrandonTRamos/Podcasts/pull/56
[p61]: https://github.com/BrandonTRamos/Podcasts/pull/61
[p65]: https://github.com/BrandonTRamos/Podcasts/pull/65
[p67]: https://github.com/BrandonTRamos/Podcasts/pull/67
[p68]: https://github.com/BrandonTRamos/Podcasts/pull/68
[p71]: https://github.com/BrandonTRamos/Podcasts/pull/71
[p74]: https://github.com/BrandonTRamos/Podcasts/pull/74
[p76]: https://github.com/BrandonTRamos/Podcasts/pull/76
[p77]: https://github.com/BrandonTRamos/Podcasts/pull/77
[p79]: https://github.com/BrandonTRamos/Podcasts/pull/79
[p89]: https://github.com/BrandonTRamos/Podcasts/pull/89
[p91]: https://github.com/BrandonTRamos/Podcasts/pull/91
[p96]: https://github.com/BrandonTRamos/Podcasts/pull/96
[p101]: https://github.com/BrandonTRamos/Podcasts/pull/101
[p108]: https://github.com/BrandonTRamos/Podcasts/pull/108
[p116]: https://github.com/BrandonTRamos/Podcasts/pull/116
[p119]: https://github.com/BrandonTRamos/Podcasts/pull/119
[p126]: https://github.com/BrandonTRamos/Podcasts/pull/126
[p127]: https://github.com/BrandonTRamos/Podcasts/pull/127
[p136]: https://github.com/BrandonTRamos/Podcasts/pull/136
[p145]: https://github.com/BrandonTRamos/Podcasts/pull/145
[p150]: https://github.com/BrandonTRamos/Podcasts/pull/150
[p152]: https://github.com/BrandonTRamos/Podcasts/pull/152
[p157]: https://github.com/BrandonTRamos/Podcasts/pull/157
[p161]: https://github.com/BrandonTRamos/Podcasts/pull/161
[p165]: https://github.com/BrandonTRamos/Podcasts/pull/165
[p173]: https://github.com/BrandonTRamos/Podcasts/pull/173
[p174]: https://github.com/BrandonTRamos/Podcasts/pull/174
[p179]: https://github.com/BrandonTRamos/Podcasts/pull/179
[p180]: https://github.com/BrandonTRamos/Podcasts/pull/180
[p182]: https://github.com/BrandonTRamos/Podcasts/pull/182
[p197]: https://github.com/BrandonTRamos/Podcasts/pull/197
[p199]: https://github.com/BrandonTRamos/Podcasts/pull/199
[p205]: https://github.com/BrandonTRamos/Podcasts/pull/205
[p215]: https://github.com/BrandonTRamos/Podcasts/pull/215
[p218]: https://github.com/BrandonTRamos/Podcasts/pull/218
[p220]: https://github.com/BrandonTRamos/Podcasts/pull/220
[p221]: https://github.com/BrandonTRamos/Podcasts/pull/221
[p223]: https://github.com/BrandonTRamos/Podcasts/pull/223
[p224]: https://github.com/BrandonTRamos/Podcasts/pull/224
[p226]: https://github.com/BrandonTRamos/Podcasts/pull/226
[p228]: https://github.com/BrandonTRamos/Podcasts/pull/228
[p235]: https://github.com/BrandonTRamos/Podcasts/pull/235
[p237]: https://github.com/BrandonTRamos/Podcasts/pull/237
[p242]: https://github.com/BrandonTRamos/Podcasts/pull/242
[p244]: https://github.com/BrandonTRamos/Podcasts/pull/244
[p268]: https://github.com/BrandonTRamos/Podcasts/pull/268
[p278]: https://github.com/BrandonTRamos/Podcasts/pull/278
[p287]: https://github.com/BrandonTRamos/Podcasts/pull/287
[p288]: https://github.com/BrandonTRamos/Podcasts/pull/288
[p289]: https://github.com/BrandonTRamos/Podcasts/pull/289
[p290]: https://github.com/BrandonTRamos/Podcasts/pull/290
[p291]: https://github.com/BrandonTRamos/Podcasts/pull/291
[p292]: https://github.com/BrandonTRamos/Podcasts/pull/292
[p293]: https://github.com/BrandonTRamos/Podcasts/pull/293
[p295]: https://github.com/BrandonTRamos/Podcasts/pull/295
[p296]: https://github.com/BrandonTRamos/Podcasts/pull/296
[p299]: https://github.com/BrandonTRamos/Podcasts/pull/299
[p301]: https://github.com/BrandonTRamos/Podcasts/pull/301
[p302]: https://github.com/BrandonTRamos/Podcasts/pull/302
[p308]: https://github.com/BrandonTRamos/Podcasts/pull/308
[p314]: https://github.com/BrandonTRamos/Podcasts/pull/314
