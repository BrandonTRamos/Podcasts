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

## Capacitor plugins from npm (ticket 13)
Sync adds an npm plugin to Package.swift as a path into `node_modules`. **The macOS jobs don't run npm, so that path won't exist and the build will fail.** Add a step to both macOS jobs, before any step that has secrets, with no secrets in its `env`. The signing job runs no npm today, by the rule in the README and `iphone-release.yml`, so change both with it, for the owner to review:

    npm ci --ignore-scripts

`--ignore-scripts` stops package scripts running beside the signing steps. Don't run `cap sync` there. The plugin's Swift is compiled in the signing job: review it. Tried here on Linux: the install works (23 s) and leaves the lockfile alone. Not tried on a macOS runner or with a real plugin.

## A local Swift plugin
Ticket 02 did all of this: `AudioPlugin.swift`, `TinCanViewController.swift` and `SceneDelegate.swift` are the example to follow.

Docs: https://capacitorjs.com/docs/ios/custom-code and https://capacitorjs.com/docs/ios/viewcontroller

1. Swift: `@objc(AudioPlugin) public class AudioPlugin: CAPPlugin, CAPBridgedPlugin` with `identifier`, `jsName` and `pluginMethods`. Each method is `@objc func name(_ call: CAPPluginCall)`. Events: `notifyListeners`.
2. Subclass `CAPBridgeViewController` and register it there: `override open func capacitorDidLoad() { bridge?.registerPluginInstance(AudioPlugin()) }`. Plugins in the app itself are not found automatically (`packageClassList` covers npm plugins only).
3. **Use the subclass in `ios/App/App/SceneDelegate.swift`** (`window?.rootViewController = ...`). The docs say to set it in `Main.storyboard`, but there isn't one any more. The 8.5+ template makes two controllers on each launch, one from the storyboard and one from the SceneDelegate, so ticket 01 removed the storyboard and both Info.plist keys: https://github.com/ionic-team/capacitor/issues/8723
4. JavaScript: `registerPlugin<T>('Audio')` from `@capacitor/core`. The name must equal `jsName`. The spec allows it only behind the native bridge seam. Import it so the web build doesn't change (check with sha256sum of `dist/`, as ticket 01 did).
5. A new Swift file must be in `project.pbxproj` or it isn't compiled. From Linux, at the repo root, with the file in `ios/App/App/` (tried on a copy; running it again changes nothing):

       node -e "console.log(require('./node_modules/@capacitor/cli/dist/util/xcode.js').addSwiftFileToAppTarget('ios/App/App.xcodeproj/project.pbxproj','App','AudioPlugin.swift'))"

   This is the CLI's own code, not a public API. It also rewrites two harmless numbers (`0920` to `920`). It compiles, but leaves junk to tidy: see "Adding a Swift file" in [native-audio.md](native-audio.md).

`Info.plist` has `UIBackgroundModes` = `[audio]`, which ticket 02 added. So the web player may play on while the phone is locked (not tried). The project uses Swift 5 mode (`SWIFT_VERSION = 5.0`), so Swift 6 strict concurrency is not enforced in the app target.

## The shell as a page
- The page's origin is `capacitor://localhost`, not the web app's.
- The S3 staging bucket's CORS allows only the live web app and localhost:5173 (`amplify/backend.ts`). So the web app's download fallback for blocked hosts will not work in the shell. The spec doesn't use it on the iPhone, and the backend must not change.
- `import.meta.env.MODE === 'iphone'` is true only in the iPhone build, and the bundler removes the code the other client doesn't need. `IS_IPHONE_APP` (`src/client.ts`) holds that check, and `main.tsx` (service worker) and `device.ts` (new-version check) use it. **It isn't enough for a dynamic `import()`**, whose chunk would still go into the web build: see "The web build" in [native-audio.md](native-audio.md).
- Not measured on a phone: OPFS downloads and web storage in the shell.
