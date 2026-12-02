# 08: Search inside a transcript

**What to build:** An open transcript has a search field. Typing in it leaves only the passages that match, with the matching words marked. Tapping a result's time plays from there. Clearing the field brings the whole transcript back. (Spec: "Searching a transcript"; stories 34 to 37.)

**Blocked by:** 06

**Status:** ready-for-agent

**Read first:** the spec's "Searching a transcript"; ticket 06's transcript on the episode's screen; how the client matches words when searching a podcast's episodes, which is the rule to share.

- [ ] An open transcript has a search field, with a name that says it searches the transcript. It isn't there while the transcript loads, or when it failed
- [ ] With words in it, only the cues that have every word are shown, in the transcript's order, whatever the case. The speaker's name counts as part of its cue
- [ ] Each match in a cue shown is marked. The text is split into pieces of text: no markup is built from the transcript, and a transcript or a search full of markup shows as text
- [ ] The number of matching cues is shown, and announced to a screen reader. With none, the card says that nothing matches
- [ ] Clearing the field shows the whole transcript again
- [ ] Time buttons in the results play from that time, and are disabled in the same cases as elsewhere
- [ ] A result shows its speaker, even when the cue before it in the results has the same one
- [ ] The words searched for stay while the episode's screen is open, through a change of pill and back, and are gone when the screen is opened again
- [ ] Typing stays quick in a transcript of several hundred cues
- [ ] Nothing is asked of the backend: the search is of the transcript already loaded
- [ ] Tests drive the whole app over the fakes
- [ ] `npm run check` is green
