# 06: Trim black bars from book covers

**What to build:** Book covers show without the black bars that some files have at their sides or at the top and bottom, on every screen and on the lock screen. Small covers fill their square. Now Playing shows the whole cover.

**Blocked by:** 01 (One list of books, with a ring that plays)

**Status:** ready-for-agent

**Spec stories:** 13, 51

[Spec](../spec.md) · [Interactive mockups](../mockups.html#06-covers)

![A cover with black bars now, and trimmed, in a row, the mini player and Now Playing, in light and dark](../screens/06-covers.png)

This changes Swift, so read `docs/iphone/README.md` first. Use generated covers only: this repo is public.

- [ ] Bars are trimmed natively, where covers are fetched and cached, so the app's screens and the lock screen get the same picture.
- [ ] Only bars that are uniformly near black, run the full length of both opposite edges and are of about equal width are trimmed. JPEG noise in a bar doesn't stop it.
- [ ] The picture is left alone if it has no such bars, has one on one side only, or would lose more than half of itself.
- [ ] Data that can't be decoded passes through unchanged.
- [ ] Covers cached by earlier builds show trimmed too, without reconnecting and while offline.
- [x] In rows, Downloads, Book details and the mini player, a cover that isn't square fills its square and is cropped from the bottom.
- [x] Now Playing shows the whole trimmed cover, uncropped and without a filled box behind it. Podcast artwork is unchanged everywhere.
- [ ] Swift tests use generated pictures: side bars, top and bottom bars, a dark cover without bars, a one-sided bar, an almost black picture, undecodable data, and a barred cover already in the cache.
- [x] The three sizes match the picture in WebKit, in both themes.

## Comments

- The screens are proven in WebKit, in both themes, with generated covers. The unticked criteria need the Swift tests, which run only on the pull request's Mac jobs. Tick them and set the status to `done` once those have passed.
- A bar must also end at a straight edge. Otherwise a black cover with a centered title would be cropped to its lettering. So a barred cover whose own art is black along that edge keeps its bars.
- That the owner's real covers have the bars in the file is unconfirmed. Ticket 07 checks it on the phone.
