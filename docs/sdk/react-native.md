# React Native media

`@duplex-sdk/react-native` wraps the shared Duplex call engine for Android and iOS. The preview targets Expo SDK 55, React Native 0.83, and React 19.2. Use a native development build with Hermes and the New Architecture. See the [verification report](native-implementation.md) for the builds and device scenarios exercised.

After registry publication, install with `npx expo install @duplex-sdk/react-native`. For local preview artifacts, install the packed client and native tarballs together. `pnpm pack` rewrites the workspace dependency ranges when it creates the tarballs.

```json
{
  "expo": {
    "plugins": [
      ["@duplex-sdk/react-native", { "enableVideo": true, "enableBackgroundAudio": false }]
    ]
  }
}
```

Set `microphonePermission` and `cameraPermission` to describe access in your app. Set `enableVideo: false` for an audio-only app. Rebuild the development client after changing plugins. Android screen sharing is opt-in through `enableScreenShare`. iOS device-wide capture needs a ReplayKit broadcast extension configured by the application. Expo Go comes without these native modules.

```tsx
import { DuplexVideoView, initializeDuplex, useCall } from '@duplex-sdk/react-native'

initializeDuplex({ audioSession: 'managed' })

function Call({ token, url }: { token: string; url: string }) {
  const { participants, state } = useCall({ token, url, microphone: true, camera: false })
  const remote = participants.find((participant) => !participant.isLocal)
  return state === 'connected' ? (
    <DuplexVideoView track={remote?.camera ?? null} resizeMode="cover" style={{ height: 280 }} />
  ) : null
}
```

`joinCall` is the imperative entry point and lazily initializes managed audio. Await `leave` when done. `useCall` manages the connection and unmount cleanup. For your own connection lifecycle, `useCallState(call)` subscribes to participants, media state, duration, connection health, and diagnostic samples.

| Operation                            | Interface                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------- |
| Camera and microphone                | `setCamera`, `switchCamera`, `setMicrophone`                                |
| Screen-share track                   | `setScreenShare`, `participant.screenShare`                                 |
| Display metadata and active speakers | `participant.metadata`, `participant.speaking`                              |
| Messaging and subscription           | `sendMessage`, `on('message', ...)`, `setParticipantVideo`                  |
| Playback routes                      | `getAvailableAudioDevices`, `setAudioDevice`, `setSpeakerEnabled`           |
| iOS route selection                  | `showAudioRoutePicker` opens the system picker for routes such as Bluetooth |
| Network                              | `setQuality`, `getDiagnostics`, `getConnectionInfo`, `testNetwork`          |

Request camera access when the user chooses video. Display `DuplexCallError.code` and offer the system settings screen if permission was denied. Treat headset and Bluetooth availability as dynamic. Android exposes the current outputs the device supports. iOS exposes system routing and speaker override plus a system route picker.

For platform call UI and background invitations, initialize through the [optional Telcom adapter](../integrations/telcom.md). It owns audio activation and routing for those calls. Choose the audio owner before the first room join. Migrating from the browser package in a native app means removing manual media registration, moving native imports to `@duplex-sdk/react-native`, and replacing custom WebRTC views with `DuplexVideoView`. Browser applications can keep their existing package and DOM rendering.
