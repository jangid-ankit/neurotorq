# Standalone iPhone build notes

## Goal and preserved setup

Build PocketPal for the connected iPhone 16 (`com.ankit.pocketpal`) with the existing free Personal Team, Hermes, llama.rn/llama.cpp, Metal, and GGUF support. Existing uncommitted signing, entitlement, UIScene, CocoaPods deployment-target, placeholder configuration, and Debug `SKIP_BUNDLING=1` changes were preserved.

## Hermes failure diagnosis

React Native 0.87.1's `react-native-xcode.sh` invokes Hermes with `-Og` for Debug and `-O` for Release. Installed CocoaPods compiler: Hermes 250829098.0.17, HBC version 98.

The same full iOS production JavaScript bundle was compiled independently of Xcode:

- `-Og`: fails with `Error encoding bytecode` at the Metro wrapper for `phonemize/dist/en-g2p.cjs` (phonemize 1.1.0).
- `-O`: succeeds, producing approximately 22 MB of bytecode.
- The isolated English phonemizer module reproduces the same failure/success pair, eliminating unrelated application code as the cause.
- Its dictionary declaration contains 100,844 local constants. A synthetic dictionary with 65,000 constants succeeds under `-Og`, while 66,000 fails. This is consistent with a 16-bit per-function local/environment encoding limit; the exact internal failing operand has not been inspected. Release optimization eliminates the problematic unoptimized representation.

This is a compiler-mode/module-size problem, not a Metro transport, IPv6/NAT64, Metal, signing, or syntax problem. Source line numbers vary with bundling settings.

## Minimal change

Added `PocketPal.xcodeproj/xcshareddata/xcschemes/PocketPal-Standalone.xcscheme`, copied from the existing scheme with its Run configuration changed to **Release**. The original scheme remains unchanged. Release performs normal React Native bundling and optimized Hermes compilation, and the existing AppDelegate Release branch loads `main.jsbundle` from the app package.

No dependency upgrades, phonemizer removal, Hermes disablement, or inference changes are needed for the demonstrated compiler failure. Debug still skips bundling and requires Metro; select **PocketPal-Standalone** for an embedded bundle.

## Independent reproduction

From the repository root, using the Node 22.21.0 executable configured in `ios/.xcode.env.local`:

```sh
node node_modules/react-native/cli.js bundle --platform ios --dev false --minify false --entry-file index.js --bundle-output /tmp/pocketpal-main.jsbundle --sourcemap-output /tmp/pocketpal-main.map
ios/Pods/hermes-engine/destroot/bin/hermesc -emit-binary -max-diagnostic-width=80 -Og -out /tmp/pocketpal-main-debug.hbc /tmp/pocketpal-main.jsbundle
ios/Pods/hermes-engine/destroot/bin/hermesc -emit-binary -max-diagnostic-width=80 -O -out /tmp/pocketpal-main.hbc /tmp/pocketpal-main.jsbundle
```

The first compiler invocation is expected to fail; the second was verified to succeed. Metro need not remain running after bundling. Use the CocoaPods compiler to match the embedded Hermes runtime.

## Device validation

- Xcode `BuildProject` succeeded with PocketPal-Standalone / A18 in 330.88 seconds, with no errors.
- Built app: `~/Library/Developer/Xcode/DerivedData/PocketPal-chxbgvabuvhvprfhioipvfpnheoe/Build/Products/Release-iphoneos/PocketPal.app`.
- Embedded `main.jsbundle`: 21,790,302 bytes, Hermes HBC version 98 (binary header verified).
- Embedded Metal libraries include `rnllama.metallib`, `rnwhisper.metallib`, and `ggml-tensor.metallib`.
- `devicectl device install app` successfully installed `com.ankit.pocketpal` on physical iPhone 16 (A18).
- Initial launch was rejected by iOS because the phone was locked. A subsequent `devicectl device process launch --terminate-existing --console com.ankit.pocketpal` succeeded after unlock.
- Runtime console confirms `ReactInstance: evaluateJavaScript() with JS bundle`, then successful opening of `Documents/pocketpalai.db`. A later process listing confirmed PocketPal PID 7680 remained alive.
- Nonfatal existing Yoga `Could not parse yoga::Display: block` warnings appeared. No fatal startup error was observed. A canceled model download was also logged; this does not indicate a launch failure.
- Airplane Mode / Wi-Fi-off relaunch and visible-screen confirmation have been requested from the user because the physical device cannot be controlled through the available UI tools. This confirmation is pending.
- Existing app container contains no GGUF file; model inference has not been tested.
- Xcode's device-interaction tool rejected the physical iPhone because it supports only simulator interaction. Physical deployment and console inspection use Apple's `devicectl` instead.
- The actual embedded Personal Team provisioning profile expires **2026-12-27 12:31:02 UTC** (18:01:02 India time). Rebuild/reinstall with renewed signing before continuing use after expiration; standalone bundling does not remove signing expiration.

Build log: `/var/folders/g5/b0bf1y2j23jg_m5_rgmf1kyw0000gp/T/ActionArtifacts/2EEB03FD-7880-4FC0-9E27-2DB674CCFFD8/BuildProject/BuildProject-Log-20261220-195111.txt`.

No PR was opened. Repository-wide lint/typecheck/Jest checks have not been run; the change is an Xcode scheme configuration.
