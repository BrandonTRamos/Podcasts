# 02: Refuse imports that skip a seam

**What to build:** Lint refuses an import cycle, and any import of Amplify or Capacitor outside the modules that adapt them. The backend refuses unused locals and parameters, as the client does. The repo already passes all of these.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 1, 2, 3, 4, 5, 6

[Spec](../spec.md)

- [x] An import cycle fails `npm run check`.
- [x] `aws-amplify` and its subpaths fail outside the modules that import them today, and `@capacitor/*` outside the native adapters. Tests are exempt.
- [x] The failure message says which seam to use instead.
- [x] An unused local or parameter in `amplify/` fails the typecheck.
- [x] No existing lint rule is lost where the new ones apply to some files only.
- [x] The pull request shows each rule failing on a deliberate violation, and passing with it removed.

## Comments

- **Only cycles that exist at run time are refused.** With type-only imports counted (`ignoreTypes: false`), the rule reports cycles in 8 files, such as `src/books.ts` with `src/services.ts`. They vanish when compiled, so the linter's default leaves them alone, and that is what the spec's trial measured.
- An override replaces a rule's whole setting. So the Amplify adapters' override still refuses Capacitor, and the native adapters' still refuses Amplify. Other rules apply everywhere as before.
- The cycle rule needs the linter's `import` plugin, which also turns on its other correctness checks. The one that refuses an import made only for its effect is off, as styles and test setup need it.
