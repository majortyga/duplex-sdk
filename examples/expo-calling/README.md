# Expo calling example

Expo SDK 55 example with headless Duplex media, native one-to-one invitations, contacts, call history, and diagnostics. The group-room mode has its own managed audio session.

1. Start the [calling backend](../calling-backend/README.md) and create two demo users.
2. Copy `.env.example` to `.env`. Set `EXPO_PUBLIC_CALLING_URL` to your backend address reachable from the device. Use HTTPS for real accounts and media credentials.
3. Run `pnpm build:sdks` from the repository root and `pnpm --filter @duplex/example-expo-calling prebuild`.
4. Run `pnpm --filter @duplex/example-expo-calling exec expo run:android` or `expo run:ios` through the same filter on macOS. Use a development build.
5. Sign in with different users on two devices and place a call from **People**. With push disabled, leave both apps open for foreground invitation discovery.

For system invitations delivered by native push, enable `EXPO_PUBLIC_ENABLE_VOIP_PUSH` before rebuilding and configure the matching Apple/Firebase credentials. `EXPO_PUBLIC_*` values are bundled into the application. Store private push credentials and Duplex API keys on the backend.

For a group audio/video room, set `EXPO_PUBLIC_CALLING_MODE=rooms` and restart Metro. The backend must have a group room configured. This mode uses the native SDK’s managed audio. The one-to-one example uses Telecom as the audio owner.

To test a clean consumer, build and `pnpm pack` `@duplex-sdk/client`, `@duplex-sdk/react-native`, and `@duplex-sdk/telcom-adapter`. Install all three tarballs together in a fresh Expo SDK 55 app. For pnpm, put their `file:` paths in both `dependencies` and `pnpm.overrides` so the consumer also uses the local tarballs for transitive Duplex dependencies before publication. Add the native plugins from this example’s app config, then run `npx expo prebuild --no-install` and `npx expo export --platform android`. Run native Android and iOS builds and exercise the scenarios in the [integration guide](../../docs/integrations/telcom.md).
