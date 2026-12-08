# 02: The stand-in backend runs in a page and keeps what is saved

**What to build:** The stand-in backend that the client tests use can be the backend of an app that is quit and opened again. Given somewhere to keep its records, the stand-in data service still has what was saved to it when it is built again, and starts from a library chosen by name. Amplify's own sign-in runs over the stand-in Cognito without the test runner. The two are put together as one backend that the iPhone app's assembly can be given. All of it is proven in the client tests, over the stand-in native bridge, so nothing here needs a simulator. Ticket 04 gives it the real bridge. (Spec: "The stand-in backend"; stories 5, 12, 27, 28, 42.)

**Blocked by:** None (can start immediately)

**Status:** done

**Read first:** the spec's "The stand-in backend" and "Testing Decisions"; `src/test/fakes.ts`, for the stand-in data service and how the client tests build the app; `src/test/fakeCognito.ts` and `src/IphoneSession.test.tsx`, for Amplify's sign-in over the stand-in Cognito and a stand-in keychain; `src/iphoneAssembly.ts` and `src/iphoneServices.ts`, for the seam and what the real backend half does; in `docs/iphone/sign-in.md`, "Amplify, and where it keeps tokens": Amplify may be configured once only, and nothing may ask for a token before the session's storage is in use.

This is wanted whichever way the simulator is driven, so it doesn't wait for ticket 01.

- [x] Given a place to keep its records, the stand-in data service built a second time over the same place has what was saved to the first: each listening state with the time its change was made, the queue and its order, the subscriptions with their episodes, and anything else the listener can change from the screens
- [x] Given no such place, it behaves exactly as it does today. No existing client test changes
- [x] A library is chosen by name. There is an empty one, and one with a show and a few episodes. Later tickets add what their flows need
- [x] A place that already holds a library is not filled again, so what was saved is not written over by a second start
- [x] Artwork in a named library is inlined, so showing it asks the network for nothing
- [x] The stand-in Cognito can take over the page's requests without the test runner. The session tests assert what they asserted before
- [x] One function gives the assembly its backend half: Amplify's own sign-in over the stand-in Cognito, with the stand-in data service. It follows the rules in the sign-in note: configured once, and the session's storage in use before anything asks for a token
- [x] If Amplify's sign-in has to be separated from the real data service for that, the release build behaves as before, and its tests still pass
- [x] A client test builds the app with that backend over the stand-in native bridge, signs in through Amplify's code, and sees the named library
- [x] A client test saves a place and adds to the queue, builds the app again over the same keychain and the same records, and finds it signed in with the place and the queue as they were left
- [x] A client test signs out, builds the app again, and finds the sign-in screen
- [x] None of this is in the release build: the check on what it holds still passes, and names anything new that lives outside the test support
- [x] `npm run check` is green

## Comments

- 2026-12-08, agent: built as `src/test/standInBackend.ts`. `standInBackend({ library, keptIn })` is the `backend` that `assembleIphoneServices` takes; ticket 04 gives it `localStorageText(...)` as `keptIn` and the launch settings' library name. It configures Amplify itself, so the simulator's entry must not. Libraries: `empty` and `one show` (three 60-second episodes, inlined PNG artwork; their enclosures are still `media.example.com`, for ticket 05 to point at the audio server). Amplify's sign-in moved from `amplifyServices.ts` to `amplifyAuth.ts`, unchanged; `amplifyServices()` still gives both. `FakeCognito` no longer stubs `fetch` itself: a test passes `cognito.fetch` to `vi.stubGlobal`. The relaunch test also empties the device's own web storage, as the app's cache otherwise shows the place and queue whether or not the records kept them.
