# 07: Downloads, and a server that stops

**What to build:** In the simulator, a flow downloads an episode, sees it shown as downloaded, and plays it from the stored copy: the audio server is not asked for the file again, and it still plays with the server stopped. The download is there after a quit, and goes when removed. A second flow presses play on a stream with the server stopped, sees the failure on the screen, starts the server, and sees the episode play. This is the first time the downloader runs in a test. (Spec: flows 7 and 8; stories 17 to 23, 43.)

**Blocked by:** 05

**Status:** ready-for-agent

**Read first:** ticket 05's pull request and the simulator note; ticket 03's pull request, for the server's orders and its record; `docs/iphone/downloads.md`, all of it: what is kept, everything that deletes a file, and how the player picks a stored copy; in `docs/iphone/native-audio.md`, recovery: when a failed file is tried again, and when native code gives up; the client tests of downloads, download management and offline playing, which are each flow's model.

Stopping the server is a server that can't be reached. The simulator's network stays on, so recovery's "network at fault" path is not reached here (spec, "Out of Scope").

- [ ] The helper can order the audio server to stop and to answer again, and can read and empty its record
- [ ] Flow 7: the flow downloads an episode, and it is shown as downloaded
- [ ] Flow 7: the flow empties the server's record and plays the episode. The position moves, and the record shows no ask for that file
- [ ] Flow 7: with the server stopped, the episode still plays
- [ ] Flow 7: the flow quits the app and opens it again, and the episode is still shown as downloaded
- [ ] Flow 7: the flow removes the download, and the episode is no longer shown as downloaded
- [ ] Flow 8: with the server stopped, the flow presses play on an episode that isn't downloaded, and the screen shows the failure
- [ ] Flow 8: the flow starts the server, plays the episode, and the position moves
- [ ] Each flow leaves the server answering, whether it passes or fails, so that the next flow isn't broken by it
- [ ] The simulator note says how a flow makes a failure on purpose, and what stopping the server does and doesn't stand for
- [ ] A flow that fails because the app is wrong is a finding: its cause is fixed or reported in the pull request, and the flow is not weakened
- [ ] `npm run check` is green, and every iPhone job passes

## Comments
