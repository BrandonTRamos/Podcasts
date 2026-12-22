# 06: Read only the iPhone document you need

**What to build:** An agent changing the iPhone app reads the index, then one short document of rules that hold now. Evidence and history are a link away.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 26, 27, 28, 29, 30

[Spec](../spec.md)

- [x] The native audio and downloads documents start with the rules that hold now. Dated measurements, evidence, retired findings and past follow-ups are in a history document beside each.
- [x] Nothing is lost: the pull request lists where each old section went. Anything dropped is stated by the code or an ADR, which is named.
- [x] "Proven", "measured" and "not verified" stay with the claims they qualify.
- [x] The index is a table of "if you are changing this, read that", and marks history as evidence only.
- [x] The two documents keep their names. Links to them from code, docs and open tickets lead to where the text now is.
- [x] Every relative link among the changed documents leads to a file and heading that exist.
- [x] Record both documents' word counts before and after.

## Comments

### 2026-12-22: done

| Document | Words before | Words after | Its history document |
| --- | --- | --- | --- |
| `native-audio.md` | 3,223 | 1,449 | 2,215 |
| `downloads.md` | 4,364 | 4,039 | 571 |

- **`downloads.md` is not much shorter.** Nearly all of it describes what the app does now, so only the plugin comparison, the web's old downloads and what ticket 13's build did could move. It now starts with the few rules that mustn't be broken.
- **Nothing was dropped.** A script compared the old documents with the new ones, sentence by sentence. Only headings and three reworded sentences differ. The pull request says where each section went.
- One line was corrected: a file fetched ahead is moved to its place before it is ready, which the old text said is never done. `native-queue.md` already had it.
- The links in Swift comments still lead to what they cite, so no Swift changed. A second script checked every relative link and heading in `docs/iphone/`.
