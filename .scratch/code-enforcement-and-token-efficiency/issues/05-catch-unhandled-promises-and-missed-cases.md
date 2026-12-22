# 05: Catch unhandled promises and missed cases

**What to build:** Lint finds a promise nobody handles and a switch that misses a case, and the present findings are dealt with.

**Blocked by:** 02

**Status:** ready-for-agent

**Spec stories:** 7, 8, 9, 10, 11

[Spec](../spec.md)

- [ ] Type-aware lint runs in `npm run check` with the spec's three rules. Async handlers in JSX attributes are allowed.
- [ ] The new development dependency is pinned, and installs on Linux in CI and in the production deploy with the lockfile unchanged.
- [ ] Each of the 13 or so findings is fixed for its cause. `void` is used only where the rejection is known to be handled.
- [ ] A silenced finding covers one line and gives its reason.
- [ ] The switch on a listening change's kind names the kinds it ignores, and does the same as before.
- [ ] A fix that changes what happens on a failure has a client test through the app and its fake services.
- [ ] Record under Comments what each finding was, and how much longer lint takes.
