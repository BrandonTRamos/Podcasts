# 12: Split the styles by screen

**What to build:** An agent changing a screen's look reads that screen's styles and not 3,700 lines. Every screen looks the same.

**Blocked by:** 03

**Status:** ready-for-agent

**Spec stories:** 35, 36, 37

[Spec](../spec.md)

- [ ] One entry file imports a file per screen or shared concern, in today's order.
- [ ] The built stylesheet is the same before and after, byte for byte. Any difference is explained in the pull request.
- [ ] Every file is under 800 lines, and the entry in the size list is gone.
- [ ] Rules that must stay in order across files are said to be so where the order is set.
