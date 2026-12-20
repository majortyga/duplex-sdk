# Changelog

## 0.2.1

- Fixed: iOS builds failed to link with `Undefined symbol: _OBJC_CLASS_$_WebRTCModuleOptions` when used with `@duplex-sdk/react-native`, whose `@livekit/react-native-webrtc` 150 renamed that class. The adapter now depends on `@duplex-sdk/expo-callkit-telecom` 1.0.2, Duplex's fork of `expo-callkit-telecom` 1.0.1, which looks the class up at runtime under either name. If your app patched `expo-callkit-telecom` to work around this, remove the patch. Do not install the upstream `expo-callkit-telecom` alongside the adapter.

## 0.2.0

- `createServiceRouter` lets one app carry several products' calls (for example your own and Frontdesk's) on one CallKit/Telecom stack and one push handler, routing each call to the product that owns it. `deviceServices` registers one push token with several products.
- Incoming calls pass the `service` named in the push to `backend.getCall(id, { service })`.
- The Expo plugin merges a `PrivacyInfo.xcprivacy` (Device ID and User ID, linked, no tracking) by default; set `privacyManifest: false` to opt out. `supportsVideo: false` drops the Android camera permission for audio-only apps. Video stays on by default.
- The package now ships `privacy-manifest.cjs`, which the plugin needs.

## 0.1.2

- Now accepts `@duplex-sdk/react-native` 0.2.

## 0.1.1

- Documentation links now point to the public repository, majortyga/duplex-sdk.

## 0.1.0

- Initial native call lifecycle, authenticated backend callbacks, Expo plugin, and React hook preview.
