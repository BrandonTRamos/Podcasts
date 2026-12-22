# Downloads on the iPhone: history and evidence (tickets 13 and 14, 2026-11-29)

**Evidence only: don't take a rule from here.** What holds now is in [downloads.md](downloads.md). Where the two differ, that one is right.

"Read" means read that day by ticket 13, on Apple's pages or in a plugin's released code. "Research" was found before the ticket and not checked again.

## Our own Swift, not a plugin
The spec had said to start with an npm plugin. **Neither of the two free ones with background downloads does what tickets 13 and 14 ask, and their code shows it**, so a phone check of one would have shown nothing new. The search may have missed others.

| | What rules it out |
|---|---|
| [@capgo/capacitor-downloader 8.12.0](https://unpkg.com/@capgo/capacitor-downloader@8.12.0/ios/Sources/CapacitorDownloaderPlugin/CapacitorDownloaderPlugin.swift) | Read: it never uses iOS's resume data, so a download that iOS gives up on starts from nothing. If one finishes before the plugin loads, its file is copied to `tmp` and remembered [only in memory](https://unpkg.com/@capgo/capacitor-downloader@8.12.0/ios/Sources/CapacitorDownloaderPlugin/DownloadBackgroundSessionManager.swift), and the next launch deletes what it finds there: **a finished download can be lost**. It doesn't leave the audio out of backups. Research: it has no list of downloads, and can't remove a finished one |
| [capacitor-background-transfer 0.2.0](https://unpkg.com/capacitor-background-transfer@0.2.0/ios/Sources/BackgroundTransferPlugin/TransferManager.swift) | Read: **it refuses any file that comes from another origin than the address asked for** (`redirectedElsewhere`). Podcast addresses usually redirect. Research: its repository was four weeks old |
| [@capacitor/file-transfer 2.0.7](https://www.npmjs.com/package/@capacitor/file-transfer), and `@capacitor/filesystem`'s `downloadFile` | Research: they use an ordinary session, which stops when the app is suspended |
| @capawesome-team/capacitor-file-transfer | Research: it needs a paid licence, which the spec rules out, and its code can't be read |

Either of the first two would also need npm in both macOS jobs, the signing one among them, with someone else's Swift in the signed app, and Swift of our own for the rest. Our own needs none of that: **the workflows and the list of packages haven't changed.**

## Downloads from earlier builds of the iPhone app
**Nothing has been decided or deleted. It is the owner's choice.** Before ticket 13, the iPhone app used the web's downloads, kept in the page's own storage (OPFS, with `download:` records in web storage). Native code can't play them. **They are neither moved nor deleted.** They no longer show, their episodes can be downloaded again, and **they go on taking up space that the app can't free**. The spec says not to move the installed web app's, but says nothing of deleting these. So deleting them needs the owner's say. To do that, remove every file in OPFS and the `download:` records, in the iPhone app only. The installed web app had storage of its own, which none of this touched. It is retired (ADR 3), and the owner has deleted it from the home screen. **Don't suggest deleting the app**: that deletes the new downloads too.

## What ticket 13's build did, before ticket 14
- It couldn't make out a record with a new state or reason. **Ticket 13's build treats the whole file as unreadable.** Later builds keep it.
- One that is being removed is never resumed. Until ticket 14, cancelling could start it again, if iOS gave up on it or the network returned at that moment.
- Copies are first made when ticket 14's build first reads the records. Ones damaged before then can't be recovered, but the audio is kept.
