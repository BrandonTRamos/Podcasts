# 12: Split the styles by screen

**What to build:** An agent changing a screen's look reads that screen's styles and not 3,700 lines. Every screen looks the same.

**Blocked by:** 03

**Status:** done

**Spec stories:** 35, 36, 37

[Spec](../spec.md)

- [x] One entry file imports a file per screen or shared concern, in today's order.
- [x] The built stylesheet is the same before and after, byte for byte. Any difference is explained in the pull request.
- [x] Every file is under 800 lines, and the entry in the size list is gone.
- [x] Rules that must stay in order across files are said to be so where the order is set.

## Comments

- `src/index.css` is now only imports, of 31 files in `src/styles/`. The longest is `motion.css`, at 300 lines.
- The built stylesheet is the same byte for byte: 52.67 kB, SHA-256 `5930949bbb42e87992d906bb2c4874eed90b1adcd4fe0e6745d15bb0bf7f9a3b` before and after. So is every other file of the build.
- The pieces joined back together, a blank line between each, are the old file exactly.
- The order, and the files known to rely on it, are explained in `src/index.css`.
