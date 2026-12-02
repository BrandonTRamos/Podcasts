# 01: Builds and tests run on Node 24

**What to build:** Everything that runs Node outside Lambda uses Node 24: the owner's machine, CI, the iPhone app's web build and the production build. The backend functions stay on Node 22 for now (ticket 02). Nothing changes in the web app or the iPhone app. (Spec: "The tooling's version"; stories 6, 7, 9, 10.)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Read first:** the spec's Implementation Decisions; `amplify.yml` and the workflows, which all read the Node version file; `scripts/repair-lockfile.cjs` and what the README's Prerequisites say about it.

- [ ] The Node version file says 24, major version only. No workflow or build names a version of its own
- [ ] The work is done on Node 24 itself (`nvm install` reads the file), not on the Node 22 this machine has today
- [ ] The lockfile is the one Node 24's npm makes, and `npm ci` leaves it unchanged. No dependency is upgraded unless Node 24 or npm 11 forces it; any that is, is named in the pull request with the reason
- [ ] The lockfile repair script works under npm 11, or is removed if npm 11 no longer needs it. Its comment and the README say which npm, and which of the two happened
- [ ] The README's Prerequisites say Node 24
- [ ] No test assertion changes. A test that fails only on Node 24 has its cause fixed, and the pull request says what it was
- [ ] `npm run check`, `npm run build` and `npm run build:iphone` are green on Node 24
- [ ] The pull request's checks are green, the iPhone web build among them
- [ ] The pull request says what to expect on merging: production builds with Node 24 and deploys, and the functions are still on Node 22. It also says the owner's machine needs `nvm install` once

## Comments
