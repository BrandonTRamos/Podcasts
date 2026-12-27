# Offline

## Local copy

[Local copy](../src/localCopy.ts) keeps podcasts, categories, Latest, the queue and each opened podcast’s episodes and listening state. [Device storage](../src/device.ts) uses `localStorage` under `tincan.device.` with a [listener-specific prefix](../src/deviceAccount.ts). Lists normally show the copy immediately, then the live answer. Episode requests with `waitForLive` bypass the copy. Offline, observation resumes when the device reconnects.

## Unsynced changes

[The listening store](../src/listening.ts) retries unsaved position, played and queue changes across relaunches. Each episode’s writes run serially, oldest first. The backend conditionally saves `EpisodeState.changedAt` so a late offline write cannot replace a newer change. [Device clocks decide](adr/0001-most-recent-listening-change-wins.md). See [native persistence](iphone/listening-changes.md#how-an-episode-change-gets-to-the-backend) for what must survive a stopped page.

## Sign-in

An expired session without network access opens the local copy. The offline indicator appears, downloads can play and other episodes are unavailable. Reconnection renews the session or prompts for sign-in before sync. [Signing out](iphone/sign-in.md#signing-out) clears the outgoing account’s records. Check [deletion rules](iphone/downloads.md#what-deletes-a-file) before testing.
