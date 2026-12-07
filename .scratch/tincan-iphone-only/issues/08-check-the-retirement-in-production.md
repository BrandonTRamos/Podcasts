# 08: Check the retirement in production

**What to build:** Nothing is built. This checks that ticket 07 did in production what it said: the address serves the retirement page, a signed build got its configuration the new way and reached the phone, and the owner's browser was cleared. The pull request holds only this ticket file. Nothing of the web's code is deleted until this is done. (Spec: "The retirement page's clearing is checked once by hand"; stories 10 to 15, 17.)

**Blocked by:** 07

**Status:** ready-for-agent

**Read first:** ticket 07 and its pull request; `docs/agents/issue-tracker.md`, "Guiding the owner"; `docs/iphone/phone-checks.md`.

**Human steps:** the owner opens the old address in the desktop browser they used TinCan in, and opens the new build on the iPhone. One step per message.

- [ ] Production is ticket 07's commit or a later one, by the marker at the live address
- [ ] The live address serves the retirement page, the configuration file and the marker, and the configuration's SHA-256 is the marker's. What was fetched and when is in Comments, with nothing that identifies the AWS account beyond what the file already makes public
- [ ] The address no longer serves the web app's script or its service worker
- [ ] The signed build that ticket 07's merge started finished and uploaded to TestFlight. Its run is linked in Comments. If it failed, the cause is found before anything else is asked of the owner
- [ ] The owner opened the old address in their desktop browser and saw the retirement page, not the web app. Recorded in Comments
- [ ] After that, the browser holds no TinCan service worker, stored shell, stored downloads or local records for that address. The owner is guided to where the browser shows this, one step at a time. Recorded in Comments
- [ ] The owner installed that build from TestFlight, and it opened signed in with the library loaded. Recorded in Comments
- [ ] Anything that failed becomes a new ticket in this feature, and blocks tickets 09 to 12. It is not fixed here
- [ ] If the owner wants the web app back, say so in Comments and stop: reverting ticket 07 is its own pull request
