# 01: Builds and tests run on Node 24

**What to build:** Everything that runs Node outside Lambda uses Node 24: the owner's machine, CI, the iPhone app's web build and the production build. The backend functions stay on Node 22 for now (ticket 02). Nothing changes in the web app or the iPhone app. (Spec: "The tooling's version"; stories 6, 7, 9, 10.)

**Blocked by:** None (can start immediately)

**Status:** done

**Read first:** the spec's Implementation Decisions; `amplify.yml` and the workflows, which all read the Node version file; `scripts/repair-lockfile.cjs` and what the README's Prerequisites say about it.

- [x] The Node version file says 24, major version only. No workflow or build names a version of its own
- [x] The work is done on Node 24 itself (`nvm install` reads the file), not on the Node 22 this machine has today
- [x] The lockfile is the one Node 24's npm makes, and `npm ci` leaves it unchanged. No dependency is upgraded unless Node 24 or npm 11 forces it; any that is, is named in the pull request with the reason
- [x] The lockfile repair script works under npm 11, or is removed if npm 11 no longer needs it. Its comment and the README say which npm, and which of the two happened
- [x] The README's Prerequisites say Node 24
- [x] No test assertion changes. A test that fails only on Node 24 has its cause fixed, and the pull request says what it was
- [x] `npm run check`, `npm run build` and `npm run build:iphone` are green on Node 24
- [x] The pull request's checks are green, the iPhone web build among them
- [x] The pull request says what to expect on merging: production builds with Node 24 and deploys, and the functions are still on Node 22. It also says the owner's machine needs `nvm install` once

## Comments

- Done on Node 24.23.0 / npm 11.21.3 (`nvm install` from `.nvmrc`). The lockfile npm 11 makes (install + repair) is byte-identical to the old one; `npm ci` leaves it unchanged. No dependency upgraded, no `EBADENGINE` warning.
- Repair script: still needed. Under npm 11 a plain `npm install` drops 68 lockfile lines and `npm ci` then fails; the script, unchanged, restores them. Comment and README updated to say so.
- `npm run check` (60 files, 904 tests), `npm run build`, `npm run build:iphone` green on Node 24. No test failed on Node 24, nothing to fix.
