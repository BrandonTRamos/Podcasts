# 08: Existing data migration

**What to build:** Carry the original listener's library into their existing account where possible and verify the upgrade on a test backend. New listeners must start empty, regardless of who signs in first.

**Blocked by:** 02: Feed and episode isolation, 03: Private listening state, 05: Download isolation, 06: Audiobook isolation

**Status:** done

**Spec stories:** 1, 2, 3, 4, 5, 8, 22

- [x] Verify the target environment and original account before assigning any legacy data. If ownership cannot be established, stop assignment and report the gap. Never use the first login to determine ownership.
- [x] Preserve subscriptions, private feeds, categories, favorites, order, episodes including older saved items, queue, listening state, book positions and valid pending requests. Retain relationships, identifiers and change times where possible.
- [x] Adopt legacy local data only for the verified original listener. Check downloads, preferences, restored playback and pending offline changes across the upgrade. No other account can see or replay them.
- [x] Use synthetic legacy records and two authenticated accounts on a test backend. Sign in as the second account first. Check the original login before and after migration, rerun the migration and confirm no duplication, reassignment or overwrite of newer changes.
- [x] Provide a concise procedure for applying and verifying the migration, including how to handle writes from an older build during the transition. Verify that legacy clients cannot bypass account isolation.
- [x] Compare what carried over with the starting library and report gaps without exposing private data. Do not deliberately reset the library or add a separate backup step. Keep test execution separate from production rollout.

## Comments

### Agreed public test seams before implementation

- Testing Decisions 3. Exercise the administrator migration against synthetic inventories and a new isolated backend. Check target rejection, relationships, counts and retries through the migration report. Only authenticated API requests can establish deployed isolation and old-client behavior.
- Testing Decisions 1. Launch the full app with a persistent fake iPhone across both logins, offline recovery and sign-out. Exercise the Swift journal and download store with temporary files, including late transfers. Device delivery, lock screen and Apple Keychain behavior still require a phone.

### Implementation and rehearsal

- See [migration and verification](../../../docs/library-migration.md). The CLI verifies the independently pinned environment and account, takes a hash inventory, checks physical table continuity and conditionally assigns matching graphs. A fixed receipt binds retries to the approved inventory and subject. Only the original listener can read the completed receipt for device adoption.
- Used a new isolated Amplify sandbox, no alerts, two synthetic confirmed logins with email delivery suppressed, and private synthetic feeds. Upgraded from the shared backend at `59b3a3c` to the ticket 08 schema on `804a109`. The same root, pool, app client, AppSync API and physical IDs of all six original tables survived. The receipt table was added.
- The second login went first on the upgraded backend. Both accounts saw all seven model lists empty before assignment. The original login then recovered one category, one private subscription with both order fields, two related episodes (an older saved item and an undated one), one queued and played state with its times and position, and one book place. The inaccessible original recording hash remains alongside one private book row.
- The one pending request reached ingestion but initially settled as unreachable. Deployment had removed the synthetic feed objects from the sandbox code generation bucket. Restored both fixture objects and rearmed just that same synthetic request in the sandbox. The same migration command resumed it successfully, adding one subscription and episode. In future, keep fixtures outside directories managed by deployment. No remaining synthetic library gaps. Do not reset failed production requests by hand.
- Signed-in saves advanced the episode and book positions. Repeat runs left strongly consistent hashes and counts identical across all seven tables, including the receipt. The second login remained empty and could not read known IDs, retrieve private archive results or unsubscribe the original. The original could search the same archive. Both accounts were denied old direct updates, deletes and creates, including a forged receipt. The shared Latest partition returned nothing. Tested old API operations, without installing an older binary.

### Device and checks

- Full app tests cover second login first, restoration, preference conflicts, pending changes in both journals, delayed verification after an offline upgrade, diagnostic history and sign-out without re-adoption. Swift tests cover merging old files, late transfers, journal isolation and scoped shelf restoration. A first upgrade requires online verification. An unverified device leaves old records unassigned.
- Node 24 clean install with unchanged lockfile, lint, typechecks, 1,112 tests in 84 files, client build, Capacitor sync, Swift parsing, diff check and sandbox synthesis and deployment passed. Linux Swift 6.2 ran 67 portable download and journal tests and 23 shelf and stream tests. The temporary harness used FoundationNetworking, an MP3 extension, Swift Crypto and Linux XCTest adaptations. Apple's backup exclusion flag, engine routing, Xcode and real device behavior were not verified here.
- The temporary sandbox remains for 09 with a private handoff and cleanup instructions outside git. Its synthetic feed links expire. Complete two-way API, live event, phone and Apple checks in 09 before onboarding. No production, existing sandbox, distribution, Apple or real user changes or invitations. Status applies to the integration run until merged to main.

### macOS download adoption regression

- The full [Swift job log](https://github.com/BrandonTRamos/Podcasts/actions/runs/49328826125/job/151792031806) for `1f4758d` reported one failure in 410 tests. After adoption the private download had 0 bytes instead of 20. The fixture reused the same temporary URL for two 1,000-byte files and a 20-byte file. [Foundation caches resource values on a URL](https://developer.apple.com/documentation/foundation/url/resourcevalues%28forkeys%3A%29). With a cached size of 1,000, the store rejects the 20-byte delivery as too long before adoption.
- Linux Swift 6.2 read the new size on each call. A temporary harness retaining an NSURL per arrival path reproduced the exact failure and confirmed the private transfer failed before the merge. The test now uses a fresh temporary URL per delivery, checks each transfer outcome and reads the retained private audio after relaunch. Adoption and report routing are unchanged.
- The cache reproduction passed with the fix. All 53 portable download store, report wait and waiting event tests passed with FoundationNetworking and an MP3 extension in the Linux harness. Swift parsing and all 62 app and download tests in five Vitest suites passed. Confirmation on Apple Foundation requires the macOS rerun.
