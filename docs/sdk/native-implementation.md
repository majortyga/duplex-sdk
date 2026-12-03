# Native SDK and Telcom implementation

## Scope

The native SDK uses the existing Duplex call engine. The Expo Telcom adapter owns system call presentation and delegates authenticated signaling to application callbacks. The example backend owns invitations and uses the server SDK for room and token operations. The example app consumes Duplex interfaces for media and calling. The existing REST API, infrastructure, and browser entry point remain the integration boundary for current customers.

## Entry points and behavior

- `packages/client/src/call.ts` supplies the shared call lifecycle, track state, quality selection, and diagnostics. Preserve web attachment and browser device behavior. Native rendering reads a shared media track without adding native dependencies to the browser package.
- `packages/react-native` exports initialization, call and network helpers, native audio controls, a video view, React hooks, and an Expo config plugin. Register WebRTC before creating a room, reject conflicting audio ownership, and release managed audio after the final call ends. Expo Go requires a development build for these modules.
- `packages/telcom-adapter` exports the optional Expo plugin, backend contract, and a single reactive call lifecycle. Use separate application and native call IDs and acknowledge native actions by their request IDs. Backend state controls admission. Termination invalidates pending work, including a late media join. Device registration uses the application session.
- `examples/calling-backend` supplies authenticated directory, invitation, device, history, and signaling routes. Reserve invitations before external work, derive identities from the authenticated participant, expire ringing calls, and retain cleanup work across process restarts. Push delivery uses the exact installed native payload contract.
- `examples/expo-calling` exercises call invitation, group media, native routing and video, history, and diagnostics. Document separately the app setup and credential requirements. Existing site and console documentation should link to verified integration instructions and describe the release status.

## Verification

Exercise idempotent startup, concurrent media and teardown, denied permissions, reconnect, selective subscription and recovery, duplicate native events, late backend results, stale invitations, and failed room cleanup. Test existing browser and server contracts. Run lint, type checks, package builds, and clean installations using packed artifacts. Run Metro and Expo prebuild on the packed install and attempt Android compilation with the installed toolchain. Record which platform, device, carrier, APNs, or FCM checks require an external environment. Public publishing requires explicit authorization.

## Implementation

| Component                          | Changes                                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@duplex-sdk/client` 0.3.0         | Shared cancellable join, participant metadata and screen sharing, selective video subscription, diagnostics events, and SDP candidate parsing. The renderer bridge is an internal subpath.                                                                    |
| `@duplex-sdk/react-native` 0.1.0   | Expo plugin, native initialization, managed or external audio, device routing, native renderer, network probe, and React hooks. It pins LiveKit React Native 3.2.0 and its WebRTC module 150.2.0.                                                             |
| `@duplex-sdk/telcom-adapter` 0.1.0 | Independent Expo plugin and optional Telecom dependency. The state machine maps native IDs to authenticated backend invitations, acknowledges action requests, reconciles reconnects and terminal states, and synchronizes mute with system audio activation. |
| Calling backend                    | Express, SQLite, expiring sessions, per-installation device ownership, one accepted recipient device, SSE, scoped media tokens, signed room-end reconciliation, and durable room cleanup. APNs VoIP and FCM HTTP v1 providers run on the backend.             |
| Expo example                       | Authenticated contacts, call history, outgoing and incoming call controls, connected video and audio routes, and an explicitly configured group-room mode.                                                                                                    |
| Existing packages and dashboard    | Build and publication tooling includes the two new packages. The dashboard links to the SDK guide. The control plane and infrastructure files are preserved.                                                                                                  |

Use the [native SDK guide](react-native.md) to install or migrate a media integration. Follow the [Telcom guide](../integrations/telcom.md) for system invitations and the [backend example](../../examples/calling-backend/README.md) for an authenticated example. The [Expo example](../../examples/expo-calling/README.md) contains the setup for calls and group rooms.

For local release artifacts, run `pnpm build:sdks`, followed by `pnpm pack` from each SDK package directory. Review contents with `npm pack --dry-run`. The release script publishes dependencies before consumers and uses pnpm so workspace dependency ranges are rewritten. Use `pnpm publish:sdks --dry-run` for a preview of the release. Registry publication requires explicit release authorization.

## Test results

| Area                                            | Status and evidence                                                                                                                                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared browser and server behavior              | Verified locally. The 52-suite run passed all 768 tests with an isolated PostgreSQL database. The suite covered the existing server, storage, metering, and browser contracts alongside the native and example regressions. |
| Native SDK and Telcom logic                     | Verified with automated transport and native event doubles. Cases cover audio ownership, interrupted joins, reconnects, muted activation, native action IDs, duplicate invitations, and notification token changes.         |
| Example backend                                 | Verified through HTTP integration tests with SQLite and a Duplex API test double. Cases cover concurrent device acceptance, scoped credentials, stale invitations, signed webhooks, and room cleanup retry.                 |
| Expo plugin configuration                       | Verified locally with config introspection, plugin tests, and Android prebuild. Push opt-in, permission preservation, configured timeouts, and repeated application were exercised.                                         |
| Dashboard                                       | Verified in the local browser server. The landing page and `/sdk` returned HTTP 200 with SDK links.                                                                                                                         |
| Packaging                                       | Five local tarballs produced. Both native plugins and generated declarations were included. Workspace URLs were rewritten and compiled tests were excluded.                                                                 |
| System call UI, audio devices, and native media | Device verification required. The automated native cases use doubles.                                                                                                                                                       |
| Provider delivery and carrier transport         | External infrastructure required. APNs, FCM, real carrier handoff, and TURN media transmission remain physical verification gates.                                                                                          |

The frozen lockfile installed successfully. All 24 typecheck tasks, SDK builds, lint, and the whitespace check passed. All existing lockfile entries retained their original resolution.

A clean Expo SDK 55 consumer installed the packed native SDKs on React Native 0.83.10. It resolved one instance each of React, React Native, LiveKit, and WebRTC. Android prebuild generated New Architecture and Hermes settings. Metro exported Android and iOS Hermes bundles. Expo autolinking discovered LiveKit React Native, WebRTC, and Expo CallKit Telecom. iOS config introspection confirmed that explicitly enabling VoIP pushes adds the expected background modes and APNs entitlement.

A separate consumer installed the browser, server, and React UI artifacts. Their public entry points loaded, and the package graph contained no native media or Telecom packages.

A second clean Expo app installed and bundled the native media package without the Telcom adapter. The install contained no `expo-callkit-telecom` package.

The compiled example backend also passed a loopback HTTP smoke test for anonymous access rejection, sign-in, directory lookup, logout, and session revocation.

Android APK compilation is unverified. The Gradle wrapper distribution download stalled. A locally cached Gradle 9.3.1 build reached project setup, module prebuild, and New Architecture autolinking. Its dependency downloads stalled. An offline diagnostic identified missing AARs at `:app:checkDebugAarMetadata`, including `react-android:0.83.10`, WebRTC `android-prefixed:150.7871.04`, and AndroidX `core-telecom:1.0.1`. The iOS result is an exported Hermes bundle and config introspection. Xcode compilation, signed builds, and physical-device calls remain release gates.

## Release gates

- Validate a signed iOS development build on macOS and an Android development build on an APK-capable host. Confirm plugin-generated deployment targets, app permissions, and native module linking on both platforms.
- Attach physical Android and iOS devices. Verify audio and video between native devices and a browser, then verify Bluetooth, wired audio, speaker, camera switching, and lock-screen interruption handling.
- Enable APNs and FCM in an isolated project. Verify token refresh, cancellation, timeout, invalid-token removal, duplicate delivery, and cold-start or killed-process behavior on supported OS versions.
- Follow the repository’s [network verification procedures](../networking.md) against an isolated Duplex deployment. Verify direct media, TURN over UDP and TLS, TCP 443, packet loss, high latency, low bandwidth, and Wi-Fi/carrier transitions.
