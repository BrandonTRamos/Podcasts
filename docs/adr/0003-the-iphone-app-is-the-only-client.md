# 3. The iPhone app is the only client

Status: accepted (TinCan: the iPhone app only, ticket 07)

## Context

The owner listens on the iPhone app. The web app and the installed web app were still built, tested, deployed and documented beside it, and the owner no longer wanted either. Keeping them cost something at every change:

- Two of everything that touches the device: a player, downloads and a playback log for each client, and a backend service, the download fallback, that only the web app called.
- Tests outweighed the code they tested, and most were built over the web app's player and downloads, which the phone never runs. A green check said little about the app on the phone.
- Signed iPhone builds read production's configuration back out of the web app's script, then built the web app again to compare pages. The web app could not go until that was replaced.

The installed web app had already been retired on the iPhone in favour of the iPhone app (ADR 2). The web app was what the owner would have fallen back on if the iPhone app failed them.

## Decision

- The web app and the installed web app are retired. The iPhone app is the only client. Nothing is built, tested or deployed for the web app once the tickets after this one have removed it.
- Amplify Hosting stays connected to `main`. It is the backend's only deploy path and holds the alert settings. In place of the web app it publishes three files: a page saying that TinCan is now the iPhone app, production's configuration (`amplify_outputs.json`, as the backend deploy wrote it), and the deploy marker (`deployed-commit.txt`, the commit deployed and the configuration's SHA-256).
- The page clears what the web app left in a browser that opens it: the service worker's registration and stored shell, the stored downloads, and the local records, sign-in included. The web app's service worker asks the network first for a page, so a browser that still has it stored is shown this page whenever it is online.
- Signed iPhone builds take production's configuration from that published file. A build on `main` still waits until production's backend is its commit's, and takes the file only if its hash is the marker's. The configuration was already public: the web app served it to every visitor inside its script.
- Decision 2 stands: the iPhone app is a native shell around the web code, with our own native audio. The screens are still web code inside the shell. Only its words "the same built files as the web app" are out of date, as there is no longer a web app to share them with.

## Consequences

- **The iPhone app is the only way to listen.** Decision 2 notes that listening locked for longer than 79 seconds was never measured, and most of the iPhone tickets' phone checks were accepted untried. There is no other client to fall back on, short of reverting the pull request that retired the web app and deploying. Until the web app's code is deleted (ticket 13 of that work), one revert brings it back whole.
- **A revert does not bring back what a browser cleared.** A browser that opened the retirement page has lost its stored downloads and its sign-in. Signing in again and downloading again put that right.
- **A browser offline is not reached.** Offline, the old service worker opens the stored web app, which then can't reach anything new. Nothing is done about that.
- The web app's address keeps answering, with the retirement page, so an old bookmark doesn't open a broken page.
- A browser look at the screens while working on them (`npm run dev`) is kept, as a look only.
