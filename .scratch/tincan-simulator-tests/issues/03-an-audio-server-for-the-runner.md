# 03: An audio server for the runner

**What to build:** A small server that stands in for the podcasts' audio files during a simulator run. It serves a folder of files with byte ranges, as Apple's player and the downloader ask for them. A flow can order it over HTTP to stop answering and to answer again, and can read back what was asked of it. It is proven in the builds' tests, over real HTTP on the machine's own address, so nothing here needs a simulator. Ticket 05 starts it in the job. (Spec: "The audio stand-in"; stories 19, 28, 32, 43.)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Read first:** the spec's "The audio stand-in"; ticket 02's server, with `git show 7788c48:.github/temporary-simulator/server.py`, which answered byte ranges for Apple's player in a simulator; the scripts beside the builds' tests, for how a script here is written and run; in `docs/iphone/downloads.md`, what the downloader asks of a server and how it resumes.

This is wanted whichever way the simulator is driven, so it doesn't wait for ticket 01.

- [ ] A script, run with Node as the other scripts are, with no new dependency. It is given a folder and listens on the machine's own address only. It says which port it has
- [ ] It serves the folder's files whole, and in part for a byte range, with the headers that say ranges are taken and which bytes were sent. It answers an ask for the headers alone. It gives each file a type that Apple's player accepts, by its ending
- [ ] An ask for a range it can't satisfy, or a file it doesn't have, is refused as a real server would
- [ ] An order to stop answering: from then on it takes each connection and closes it without an answer, and answers in progress are cut off. An order to answer again undoes that
- [ ] Its record lists each ask: the file, the range, when, and whether it was answered or came while stopped. A flow reads the record over HTTP, and can empty it
- [ ] Orders and the record are on paths that no file's name can clash with
- [ ] When it is ended, it writes its record to a file, so that the job can keep it
- [ ] The builds' tests cover each of those over real HTTP, with small made-up files: a whole file, a range, a bad range, a missing file, stopping with an answer in progress, starting again, the record and emptying it
- [ ] `npm run check` is green

## Comments
