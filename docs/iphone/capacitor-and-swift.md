# Capacitor and Swift (ticket 01, checked 2026-11-28)

## Versions
- Capacitor **8.6.3** is npm `latest` (released 2026-11-25, with security fixes). 9.0.0-rc.1 is `next`: not used. `npm view @capacitor/ios dist-tags`; https://github.com/ionic-team/capacitor/releases
- `@capacitor/core` is a dependency. `@capacitor/cli` and `@capacitor/ios` are dev dependencies. Capacitor 8 needs Node 22+ and Xcode 26+: https://capacitorjs.com/docs/updating/8-0
- Swift Package Manager, no CocoaPods (the default from 8): https://capacitorjs.com/docs/ios/spm

## npm: a trap
`npm install <pkg>` drops four nested `@opentelemetry/core` lockfile entries. `npm ci` then FAILS, so CI and the Amplify deploy would fail too. The postinstall repair runs too early to catch it. Always run afterwards:

    npm run postinstall && npm ci && git status --short package-lock.json

Measured on npm 10.9.9.

## Sync runs on Linux (proven)
- `npm run sync:iphone` runs here and on ubuntu runners. `cap add ios` worked on Linux too. Neither needs Xcode with SPM.
- Committed: `ios/App/CapApp-SPM/Package.swift` (generated: never edit it by hand). CI fails if sync would change `ios/`.
- Git-ignored, and passed from the Linux job to the macOS job as an artifact: `ios/App/App/{public,capacitor.config.json,config.xml}`.
- With iOS 27 as the minimum, sync writes `.iOS(.v27)`, which needs Swift tools 6.4. Hence `experimental.ios.spm.swiftToolsVersion: "6.4"` in `capacitor.config.json`. The default, 5.9, has no `.v27`. Examples using it: vapor/vapor and EhPanda's Package.swift.
- Keep `project.pbxproj`. Don't convert to Xcode 27.2's JSON project format: sync then logs an error but exits 0, and Package.swift goes stale: https://github.com/ionic-team/capacitor/issues/8607
- In 9.0.0-rc.0, sync broke plugins' Package.swift when the app's target was iOS 18 or later. Fixed in rc.1. Check this before moving to 9: https://github.com/ionic-team/capacitor/issues/8730

## Capacitor plugins from npm
**There are none.** Ticket 13 wrote its own Swift instead: see [downloads-history.md](downloads-history.md#our-own-swift-not-a-plugin). A later ticket that wants one has this to do:

Sync adds an npm plugin to Package.swift as a path into `node_modules`. **The macOS jobs don't run npm, so that path won't exist and the build will fail.** Add a step to both macOS jobs, before any step that has secrets, with no secrets in its `env`. The signing job runs no npm today, by the rule in [signed-builds.md](signed-builds.md) and `iphone-release.yml`, so change both with it, for the owner to review:

    npm ci --ignore-scripts

`--ignore-scripts` stops package scripts running beside the signing steps. Don't run `cap sync` there. The plugin's Swift is compiled in the signing job: review it. Tried here on Linux: the install works (23 s) and leaves the lockfile alone. Not tried on a macOS runner or with a real plugin.

## A local Swift plugin
Ticket 02 did all of this: `AudioPlugin.swift`, `TinCanViewController.swift` and `SceneDelegate.swift` are the example to follow.

Docs: https://capacitorjs.com/docs/ios/custom-code and https://capacitorjs.com/docs/ios/viewcontroller

1. Swift: `@objc(AudioPlugin) public class AudioPlugin: CAPPlugin, CAPBridgedPlugin` with `identifier`, `jsName` and `pluginMethods`. Each method is `@objc func name(_ call: CAPPluginCall)`. Events: `notifyListeners`.
2. Subclass `CAPBridgeViewController` and register it there: `override open func capacitorDidLoad() { bridge?.registerPluginInstance(AudioPlugin()) }`. Plugins in the app itself are not found automatically (`packageClassList` covers npm plugins only).
3. **Use the subclass in `ios/App/App/SceneDelegate.swift`** (`window?.rootViewController = ...`). The docs say to set it in `Main.storyboard`, but there isn't one any more. The 8.5+ template makes two controllers on each launch, one from the storyboard and one from the SceneDelegate, so ticket 01 removed the storyboard and both Info.plist keys: https://github.com/ionic-team/capacitor/issues/8723
4. JavaScript: `registerPlugin<T>('Audio')` from `@capacitor/core`. The name must equal `jsName`. The spec allows it only behind the native bridge seam. Import it only from code that `src/iphoneServices.ts` reaches, never from the screens.
5. A new Swift file must be in `project.pbxproj` or it isn't compiled. From Linux, at the repo root, with the file in `ios/App/App/` (tried on a copy; running it again changes nothing):

       node -e "console.log(require('./node_modules/@capacitor/cli/dist/util/xcode.js').addSwiftFileToAppTarget('ios/App/App.xcodeproj/project.pbxproj','App','AudioPlugin.swift'))"

   This is the CLI's own code, not a public API. It also rewrites two harmless numbers (`0920` to `920`). It compiles, but leaves junk to tidy: see "Adding a Swift file" in [native-audio.md](native-audio.md#adding-a-swift-file-to-projectpbxproj).

`Info.plist` has `UIBackgroundModes` = `[audio]`, which ticket 02 added. Native audio needs it to play in the background. The project uses Swift 5 mode (`SWIFT_VERSION = 5.0`), so Swift 6 strict concurrency is not enforced in the app target.

## Swift unit tests (ticket 05)
- **AppTests runs on macOS.** It compiles the Swift files under test itself and needs no simulator, host app, signing, web code or secret. [TinCan Checks](xcode-cloud.md#validation) runs the tests after checking the unsigned iPhone build. The [native input filter](../../scripts/iphone/needsRelease.ts) selects relevant PRs. GitHub’s two Mac jobs run only during confirmed quota exhaustion.
- So **a file it tests may import only what macOS has too**, such as Foundation: no UIKit, Capacitor or `AVAudioSession`. Put the logic in a file of its own and have the class that uses Apple's audio call it, as `Place.swift` and `Recovery.swift` do.
- The three shared schemes live in `App.xcodeproj/xcshareddata/xcschemes/`. Use `AppTests` for macOS tests, `App` for the unsigned compile and manual-signing backup, and `TinCanCloud` for automatically signed Cloud archives.
- Put runtime fixtures in the AppTests target’s Resources phase and load them through the test bundle. Apple can run tests on a different machine without the checkout. For example, `StreamingSmartSpeedPipelineTests` reads the synthetic recordings from the bundled `pilot` folder. Keep these files out of the app target. Include new fixture paths in the native input filter and the Apple PR workflow.
- **To add a test**: put `XTests.swift` in `ios/App/AppTests/`, and list it in `project.pbxproj` in four places, as `PlaceTests.swift` is: a build file, a file reference, the `AppTests` group, and the `AppTests` target's Sources. **The file it tests needs a second build file**, in that Sources list too, as `Place.swift` has. No `import` of the app is needed.
- When branches merge, conflicts in `project.pbxproj` are mostly lines that both added in the same place: keep both. Then check that it still parses and that both targets are there:

      node -e "const x=require('xcode').project('ios/App/App.xcodeproj/project.pbxproj');x.parseSync();console.log(Object.values(x.pbxNativeTargetSection()).filter(t=>t.name).map(t=>t.name))"

- `xcodebuild test` passes when it finds no tests, so the job also looks for how many ran.

## A Swift warning fails the build
- `OTHER_SWIFT_FLAGS` in the project's own settings is `-warnings-as-errors -Wwarning DeprecatedDeclaration`. Both targets inherit it, so the unsigned compile, the Swift tests and the signed build all stop at a warning in our Swift. Capacitor's packages don't inherit it.
- **Deprecations stay warnings.** `SampleBufferSink.swift` uses the renderer calls that iOS 27 deprecated, about 20 of them, and a new Xcode on the runner must not stop a release by deprecating more. The order of the two flags matters: the later one wins for its group.
- Fix a warning where it is. For a group that can't be fixed yet, add another `-Wwarning <group>` there, with the group's name as the warning prints it in `[#...]`.
- Don't pass the flags to `xcodebuild` on the command line: those reach the packages too.

## Adding to the native bridge (ticket 05)
A new part gets what ticket 06's log lines have (`src/native/log.ts`):
1. its interface in its own file in `src/native/`, its Capacitor half in `capacitor<Part>.ts` there, and a line each in `bridge.ts` and `capacitorBridge.ts`
2. its own Swift plugin, registered in `TinCanViewController.swift`
3. its own fake beside `src/test/fakeNativeAudio.ts`, with a line in `FakeNativeBridge`, and in its `background` if it has events. Give pages `forPage(page)`, so that a page that iOS has ended (`endPage`) can't still act

So branches conflict only in those shared lists. What the audio part must do is in the comments in `src/native/audio.ts`.
- **Anything native that must outlast the window is shared**, as `Downloader.shared` and `AudioPlugin`'s player are. iOS may [take a window's memory back](https://developer.apple.com/documentation/uikit/uiscene/diddisconnectnotification) and leave the app running (read for the review). The window's controller, plugins and page then go, and the next window has new ones. A plugin's `load()` takes over the events from the plugin before it. Nothing is known of how often iOS does this while audio plays. Look for `window disconnected`.
- **Audio commands** are done in the order given, on the main queue. Use `DispatchQueue.main.async` and not `Task`, whose order isn't guaranteed. Each carries an ID, and each state names the last one taken up. JavaScript passes over a state that names any other. A command from an older window's page is refused (`REPLACED`), or the new page would pass over every state after it (`AudioCommands.swift`).
- **A command about the loaded recording names it** (`ForItem` uses `episodeId` or `bookId`), as native code may have moved on without JavaScript having heard. If another is loaded, or none, native code takes the command's ID, answers with its state and does nothing else. So JavaScript shows what is really loaded, and nothing waits. A new command that acts on the loaded episode must do the same. `pause` names none, and pauses whatever is loaded: the listener wants silence, and a pause can't put a place in the wrong episode. `stop` names one, but for signing out, which stops whatever is loaded. `load` of the episode already loaded leaves it where it is, as that place is newer.
- **Books** uses the same main queue for command acceptance. `BookCommands` orders entry to the shared shelf actor. Each operation releases the next when accepted, so HTTP reads overlap and disconnect can cancel pending work. Window replacement refuses old calls. `join` cancels an earlier page’s sign-in even when Capacitor reuses the plugin. An `expired` event carries no private data. The page asks for the current shelf on notification and checks expiry again on foreground return.
- **Refuse a call with a code**, as that is all that the log has of it (`refusal`): `INVALID` for bad options, and otherwise one that says what failed.
- **Never send an event in the background.** JavaScript is stopped there, and may get them all at once on its return. Send none, and let it ask on its return. Check on the main thread, as the event is sent, against something that changes there as the app leaves. A check made on another queue can be out of date by then. In tests, `setIphoneVisibility` tells every part of the fake.
- **Never round a position given to JavaScript.** It compares them to tell whether the episode has moved, or its place has come from another device.
- **Capacitor's reset** (`CapacitorBridge.reset`, when iOS ends the web process) takes away the plugins' listeners but keeps the plugins. Read in its source, and not tried on a phone.
- `loaded?.x.change(to: y)`, where `y` also reads `loaded`, may stop the app: Swift checks for overlapping access as it runs, in release builds too. Read `y` into a constant first.

**Capacitor's logging is off in every build** (`loggingBehavior`). In a debug build, it would print bridge calls and answers, sign-in tokens among them: see [sign-in.md](sign-in.md).

## The shell as a page
- The page's origin is `capacitor://localhost`, not the web app's.
- There is one client build, the iPhone app's, since ticket 12 of "the iPhone app only". There is no build-time switch between clients any more.
- Not measured on a phone: web storage in the shell.
