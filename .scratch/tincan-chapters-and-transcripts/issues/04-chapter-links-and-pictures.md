# 04: Chapter links and pictures

**What to build:** Where a publisher gives a chapter a link or a picture, the list of chapters shows them, and now playing shows the playing chapter's picture in place of the podcast's artwork. The podcast's artwork is back whenever there is no picture to show. (Spec: "Chapter links and pictures"; stories 17 to 21, 38.)

**Blocked by:** 02, 03

**Status:** ready-for-agent

**Read first:** the spec's "Chapter links and pictures"; how show notes check a link and open it, which is reused and not copied; the show-notes tests' hostile fixture.

- [ ] A chapter, as the client sees it, carries its picture and its link when the publisher gives them. Show-notes chapters have neither
- [ ] In the list, a chapter's link is shown in its row, beside the button and not inside it. It passes the same check as a link in the show notes, and opens the same way: a new browsing context, no opener, no referrer
- [ ] In the list, a chapter's picture is shown small in its row. One that fails to load shows nothing, and the row is otherwise unchanged
- [ ] In now playing, the artwork is the playing chapter's picture when it has one
- [ ] A chapter without a picture shows the podcast's artwork. A picture doesn't carry over from the chapter before
- [ ] The podcast's artwork shows when the picture fails to load, and when the device is offline
- [ ] Pictures are fetched with no referrer, and an `http` address is asked for over `https`
- [ ] The mini player and the OS media controls keep the podcast's artwork
- [ ] A link or a picture that is not `http` or `https` never reaches the page, even if the data API were to return one: the client checks too
- [ ] Tests drive the whole app over the fakes: a chapter with both, with neither, with a hostile link, with a picture that fails, and offline
- [ ] `npm run check` is green
