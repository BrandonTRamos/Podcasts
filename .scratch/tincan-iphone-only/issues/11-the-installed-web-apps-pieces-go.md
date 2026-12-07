# 11: The installed web app's pieces go

**What to build:** Everything that existed so the web app could be installed, open with no network and offer its own updates is removed: the app shell and its service worker, the manifest, the home-screen icons, the install tags, the new-version watch, the update banner and reload. The iPhone app never had any of it, and is unchanged. The web's player and downloads are left for ticket 12. (Spec: "What goes"; stories 1, 5, 6, 37, 38.)

**Blocked by:** 08

**Status:** done

**Read first:** the spec's "Implementation Decisions"; `vite.config.ts`; `src/appShell.ts`, `src/serviceWorker.ts`, `src/device.ts`, `src/UpdateBanner.tsx` and where `src/SignedInApp.tsx` uses it; `scripts/iphone/clientBuilds.test.ts` and `scripts/iphone/check-app.sh`; `docs/iphone/capacitor-and-swift.md`, on how the shell differs as a page.

- [x] No build makes a service worker, and nothing registers one. The app shell's code, its build step and its tests are gone
- [x] The manifest, the home-screen icons and the page's install tags are gone, with the build step that took them out of the iPhone build and the test of the page being installable
- [x] Whether `icon.svg` is the source of anything the iPhone app uses is checked first. If it is, that use is kept and the pull request says where
- [x] The new-version watch, the update banner and reload are gone from the screens and from the device's part of the boundary, with their tests and their styles
- [x] The iPhone build holds what it held before, apart from code that could never run there. The builds test and the app check still pass, with their checks for "no service worker, no manifest" kept as they are: they now hold for the only build
- [x] The web's build still builds, without a service worker. Ticket 12 removes it
- [x] The retirement page that ticket 07 published is untouched, and still clears a service worker that a browser has
- [x] The README's "Offline" no longer describes the app shell
- [x] The pull request states the number of tests before and after, and accounts for the difference
- [x] `npm run check` is green, and so is the pull request's iPhone compile job

## Comments

- **`icon.svg`** is the source of the iPhone app's loading screen: the splash drawn in `index.html` copies it, and `src/Splash.test.tsx` checks its sound bars against it. It is also the drawing of the app icon. No build reads it, so it moved from `public/` to `src/icon.svg`, and `public/` is gone. The app icon itself is the committed `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`, unchanged.
- **The iPhone build** was compared with the one before: the same files, and `index.html` differs only in its script names and the comment naming `src/icon.svg`. The scripts and styles lost the update banner, its styles and the new-version watch that did nothing there.
- **Tests**: 1183 before, 1168 after. Gone: `src/appShell.test.ts` (7), `src/installable.test.ts` (4), `src/newVersion.test.ts` (3) and the app suite's "a new version" test (1). The builds test's web-build case now asserts the web build has no service worker, none of the install pieces and no new-version watch.
- `src/client.ts`'s `IS_IPHONE_APP` has no users now. Ticket 12 removes it with the build-time switch.
