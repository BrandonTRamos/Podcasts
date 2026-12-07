# 11: The installed web app's pieces go

**What to build:** Everything that existed so the web app could be installed, open with no network and offer its own updates is removed: the app shell and its service worker, the manifest, the home-screen icons, the install tags, the new-version watch, the update banner and reload. The iPhone app never had any of it, and is unchanged. The web's player and downloads are left for ticket 12. (Spec: "What goes"; stories 1, 5, 6, 37, 38.)

**Blocked by:** 08

**Status:** ready-for-agent

**Read first:** the spec's "Implementation Decisions"; `vite.config.ts`; `src/appShell.ts`, `src/serviceWorker.ts`, `src/device.ts`, `src/UpdateBanner.tsx` and where `src/SignedInApp.tsx` uses it; `scripts/iphone/clientBuilds.test.ts` and `scripts/iphone/check-app.sh`; `docs/iphone/capacitor-and-swift.md`, on how the shell differs as a page.

- [ ] No build makes a service worker, and nothing registers one. The app shell's code, its build step and its tests are gone
- [ ] The manifest, the home-screen icons and the page's install tags are gone, with the build step that took them out of the iPhone build and the test of the page being installable
- [ ] Whether `icon.svg` is the source of anything the iPhone app uses is checked first. If it is, that use is kept and the pull request says where
- [ ] The new-version watch, the update banner and reload are gone from the screens and from the device's part of the boundary, with their tests and their styles
- [ ] The iPhone build holds what it held before, apart from code that could never run there. The builds test and the app check still pass, with their checks for "no service worker, no manifest" kept as they are: they now hold for the only build
- [ ] The web's build still builds, without a service worker. Ticket 12 removes it
- [ ] The retirement page that ticket 07 published is untouched, and still clears a service worker that a browser has
- [ ] The README's "Offline" no longer describes the app shell
- [ ] The pull request states the number of tests before and after, and accounts for the difference
- [ ] `npm run check` is green, and so is the pull request's iPhone compile job
