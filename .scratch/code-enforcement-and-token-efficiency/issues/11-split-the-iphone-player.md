# 11: Split the iPhone player

**What to build:** The client's iPhone player hands whole concerns, such as taking changes from native code, to modules of their own. Listeners notice nothing.

**Blocked by:** 03, 05

**Status:** ready-for-agent

**Spec stories:** 34, 37

[Spec](../spec.md)

- [ ] It keeps its present exports, and sends and expects the same bridge messages in the same order.
- [ ] Each new module covers one concern and can be read alone. No import cycle appears.
- [ ] Existing client tests pass unedited.
- [ ] It fits in 800 lines with room to grow, and its entry in the size list is gone.
