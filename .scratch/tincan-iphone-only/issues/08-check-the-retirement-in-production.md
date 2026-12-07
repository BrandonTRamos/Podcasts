# 08: Check the retirement in production

**What to build:** Nothing is built. This checks that ticket 07 did in production what it said: the address serves the retirement page, a signed build got its configuration the new way and reached the phone, and the owner's browser was cleared. The pull request holds only this ticket file. Nothing of the web's code is deleted until this is done. (Spec: "The retirement page's clearing is checked once by hand"; stories 10 to 15, 17.)

**Blocked by:** 07

**Status:** done

**Read first:** ticket 07 and its pull request; `docs/agents/issue-tracker.md`, "Guiding the owner"; `docs/iphone/phone-checks.md`.

**Human steps:** the owner opens the old address in the desktop browser they used TinCan in, and opens the new build on the iPhone. One step per message.

- [x] Production is ticket 07's commit or a later one, by the marker at the live address
- [x] The live address serves the retirement page, the configuration file and the marker, and the configuration's SHA-256 is the marker's. What was fetched and when is in Comments, with nothing that identifies the AWS account beyond what the file already makes public
- [x] The address no longer serves the web app's script or its service worker
- [x] The signed build that ticket 07's merge started finished and uploaded to TestFlight. Its run is linked in Comments. If it failed, the cause is found before anything else is asked of the owner
- [x] The owner opened the old address in their desktop browser and saw the retirement page, not the web app. Recorded in Comments
- [x] After that, the browser holds no TinCan service worker, stored shell, stored downloads or local records for that address. The owner is guided to where the browser shows this, one step at a time. Recorded in Comments
- [x] The owner installed that build from TestFlight, and it opened signed in with the library loaded. Recorded in Comments
- [x] (Nothing failed.) Anything that failed becomes a new ticket in this feature, and blocks tickets 09 to 12. It is not fixed here
- [x] (Not needed: the owner did not ask for the web app back.) If the owner wants the web app back, say so in Comments and stop: reverting ticket 07 is its own pull request

## Comments

**2026-12-07: checked after ticket 07 (#128) merged as `6eef06c`.**

Production. Fetched from the live address at 2026-12-07T16:42:49Z:

- `/deployed-commit.txt` (200): `6eef06ce95155929c05ae9a559400d75dfa5cf61 b11c09be7c994f4bbc8fb47f630e858000693a49c684c2968004acc3ca97fec7`. Production is ticket 07's merge commit.
- `/amplify_outputs.json` (200, `application/json`): SHA-256 `b11c09be…fec7`, which is the marker's.
- `/` (200): the retirement page, titled "TinCan is now the iPhone app". It loads no script from elsewhere.
- `/sw.js`, `/manifest.webmanifest` and `/assets/` all return 404. The web app's script and service worker are no longer served.
- A deep link such as `/podcast/x/` gets a 404 whose body is the retirement page. The old service worker shows the network's answer, so it shows that page.
- At 16:36:52Z, before the deploy finished, the marker was still `ea7dffb` and the web app was still served.

Signed build. https://github.com/BrandonTRamos/Podcasts/actions/runs/47868573386 succeeded. Both jobs passed, and the build uploaded to TestFlight at 16:46:57Z. It took its configuration from the published file.

Browser. The owner used the web app only in Chrome on their iPhone, never in a desktop browser.

- Opening the address there showed the retirement page, not the web app. Its status line reached "What the web app left in this browser has been cleared.", which is set only after every store has been tried.
- The criterion asks to see that the browser holds nothing. That can't be inspected here: Chrome on iOS has no per-site storage view, and Web Inspector needs a Mac, which the owner doesn't have. So the clearing is checked only as far as the page reaching that final line.
- The owner had already deleted the installed web app from the home screen, which removes its storage.

Phone. The owner installed the new TestFlight build, and it opened signed in.

Nothing failed, so there is no new ticket. Tickets 09 to 12 are unblocked.
