# 02: Refuse imports that skip a seam

**What to build:** Lint refuses an import cycle, and any import of Amplify or Capacitor outside the modules that adapt them. The backend refuses unused locals and parameters, as the client does. The repo already passes all of these.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 1, 2, 3, 4, 5, 6

[Spec](../spec.md)

- [ ] An import cycle fails `npm run check`.
- [ ] `aws-amplify` and its subpaths fail outside the modules that import them today, and `@capacitor/*` outside the native adapters. Tests are exempt.
- [ ] The failure message says which seam to use instead.
- [ ] An unused local or parameter in `amplify/` fails the typecheck.
- [ ] No existing lint rule is lost where the new ones apply to some files only.
- [ ] The pull request shows each rule failing on a deliberate violation, and passing with it removed.
