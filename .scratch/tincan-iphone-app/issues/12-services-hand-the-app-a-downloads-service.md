# 12: Services hand the app a downloads service

**What to build:** A prefactor, in the web app only. Today the app builds its downloads from the device's files and network. After this, the services hand the app a downloads service. The web's is the existing one, built where the services are assembled. Nothing changes for the listener. This is what lets the iPhone app be given native downloads later. (Spec: Seams.)

**Blocked by:** None (can start immediately). It is web only and needs neither the pipeline nor the spike.

**Status:** done

- [x] The app receives a downloads service from its services and no longer builds one from the device's files and network
- [x] The service covers what the screens need: start, progress, cancel, resume, remove, what is stored and how much space it takes, and the stored copy to play
- [x] The web's downloads service is built at the one place the web app's services are assembled
- [x] Everything the listener can see or do is unchanged: downloading, progress, the badge, the downloads screen, removal, the fallback for blocked hosts, offline playback
- [x] No screen checks which client it is running in
- [x] Every existing test asserts what it asserted before; only how a test builds its services changes
- [x] `npm run check` is green

## Comments

### 2026-11-28: review fix, signing out and back in

The service lasted across sign-outs, so it kept what it knew of each download, which is not how it worked before. The app now opens its downloads from the service at each sign-in (`DownloadsService.open`), while first rendering. Opening them in an effect is too late: the last episode is then loaded from its stream, not its stored copy. `src/SigningBackIn.test.tsx` passes unchanged on commit `fccd1d1`, from before this ticket, given a stand-in for `fakeWebServices` that hands its app the raw parts.

**Possible follow-up, not asked for**: a download still running at sign-out carries on out of sight, as it did before this ticket. After signing in it shows as interrupted, with the amount stored when the files were looked at, even once it has finished. Until Resume is tapped, or the downloads are next opened, the episode streams.
