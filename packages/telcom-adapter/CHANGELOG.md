# Changelog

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
