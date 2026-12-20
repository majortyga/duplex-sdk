# Changelog

## 0.2.1

- Fixed: apps crashed on load under Hermes with `Property 'DOMException' doesn't exist`, because livekit-client subclasses `DOMException` as soon as it is imported. The SDK now installs a minimal `DOMException` before loading it, only when the runtime has none, so apps no longer need their own Metro or Babel polyfill.

## 0.2.0

- Added `isScreenSharing` to the call hook, and `setScreenShare` now reports whether sharing started. Requires `@duplex-sdk/client` 0.4.

## 0.1.1

- Documentation links now point to the public repository, majortyga/duplex-sdk.

## 0.1.0

- Initial Expo SDK 55 preview with native initialization, audio ownership, video view, and headless hooks.
