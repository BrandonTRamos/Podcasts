# 10: Split the signed-in app

**What to build:** The signed-in app hands whole concerns to modules of their own, so an agent changing one doesn't read the rest. Listeners notice nothing.

**Blocked by:** 03, 05

**Status:** ready-for-agent

**Spec stories:** 34, 37

[Spec](../spec.md)

- [ ] It keeps its present exports.
- [ ] Each new module covers one concern and can be read alone. No import cycle appears.
- [ ] Existing client tests pass unedited.
- [ ] It fits in 800 lines with room to grow, and its entry in the size list is gone.
