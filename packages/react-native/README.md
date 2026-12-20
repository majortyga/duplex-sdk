# @duplex-sdk/react-native

Add voice and video rooms to an Expo app on Android or iOS. The SDK handles the room connection, microphone and camera controls, audio output selection, and connection diagnostics. Use `DuplexVideoView` for video and build the rest of the interface in React Native.

## Installation

```bash
npm install @duplex-sdk/react-native
```

This release targets Expo SDK 55, React 19.2.0, and React Native 0.83.10 or a later patch in the 0.83 series. It includes the libraries it uses for media, and installs the `DOMException` global they need on Hermes, so you do not need a Metro or Babel polyfill. Use a native development build for testing. Expo Go does not contain the required native modules.

## Configure and build your app

Add the Duplex plugin to the `expo.plugins` array in your Expo config. Keep the other plugins your app uses.

```json
{
  "expo": {
    "plugins": [
      [
        "@duplex-sdk/react-native",
        {
          "microphonePermission": "Allow microphone access so others can hear you on calls.",
          "cameraPermission": "Allow camera access so you can share video on calls."
        }
      ]
    ]
  }
}
```

Customize the messages to explain how your app uses the microphone and camera. Use `enableVideo: false` for an audio-only app that does not need the camera permission from this plugin. The `enableBackgroundAudio` option enables the iOS background audio mode. Set `enableScreenShare: true` to configure the Android screen-sharing service. Sharing the whole device screen on iOS requires a ReplayKit broadcast extension in your app.

Apply the config and rebuild the native app whenever you install the SDK or change plugin options. To generate the native project and build it locally for Android, run these commands.

```bash
npx expo prebuild
npx expo run:android
```

On macOS with Xcode installed, use `npx expo run:ios` for iOS. If you use an Expo development client, add the SDK 55 version with `npm install expo-dev-client@~55.0.41` and rebuild.

## Get credentials from your backend

Your backend creates a room, checks access, and gives each authorized person their own short-lived join token. Use [`@duplex-sdk/server`](https://www.npmjs.com/package/@duplex-sdk/server) for those requests. Send the mobile app the `token` and media `url` from the same token response. Keep the project API key on the server.

## Join a room and show video

Render the screen below when the user has chosen to join and your backend has returned credentials. This example starts with both the camera and microphone off, displays the first remote participant, and gives the user a microphone button.

```tsx
import { useState } from 'react'
import { Button, Text, View } from 'react-native'
import { DuplexVideoView, useCall } from '@duplex-sdk/react-native'

export function RoomScreen({ token, url }: { token: string; url: string }) {
  const room = useCall({ token, url, microphone: false, camera: false })
  const [controlError, setControlError] = useState<string | null>(null)
  const remote = room.participants.find((participant) => !participant.isLocal)

  async function runControl(action: () => Promise<void>) {
    setControlError(null)
    try {
      await action()
    } catch (error) {
      setControlError(error instanceof Error ? error.message : 'Call control failed.')
    }
  }

  return (
    <View>
      <Text accessibilityLiveRegion="polite">
        {controlError ?? room.error?.message ?? room.state}
      </Text>
      {remote?.camera ? (
        <DuplexVideoView track={remote.camera} resizeMode="cover" style={{ height: 240 }} />
      ) : (
        <Text>{remote ? 'Camera is off or unavailable.' : 'Waiting for someone to join…'}</Text>
      )}
      <Button
        title={room.isMicrophoneOn ? 'Mute' : 'Unmute'}
        disabled={room.state !== 'connected'}
        onPress={() => void runControl(() => room.setMicrophone(!room.isMicrophoneOn))}
      />
      <Button title="Leave call" onPress={() => void runControl(room.leave)} />
    </View>
  )
}
```

Use `setCamera(true)` from a video button when the user chooses to turn on the camera. For a local preview, render the local participant's camera with the `mirror` prop. Use `resizeMode="contain"` when you want to show the entire frame. The hook leaves when the screen unmounts. Set `enabled: false` while your screen waits for credentials.

## Use the SDK outside a React hook

Use `joinCall()` if your app manages the call outside a React component. Duplex initializes its media engine the first time you join. Call `initializeDuplex()` earlier if you want to initialize it at a specific point in your app.

```ts
import { initializeDuplex, joinCall, type NativeCallOptions } from '@duplex-sdk/react-native'

export async function openVoiceRoom(credentials: Pick<NativeCallOptions, 'token' | 'url'>) {
  initializeDuplex({ audioSession: 'managed' })
  return joinCall({ ...credentials, microphone: true, camera: false, receiveVideo: false })
}
```

For an imperative call, call `await call.leave()` when the user leaves. Use `call.peers` for the current participants and `call.on('peers', listener)` for updates. The listener registration returns a function that removes it. If you already have a call object, you can pass it to `useCallState(call)` to display its state in React.

Pass `callId` and `recovery.getToken` to opt in to fresh-token recovery. Your backend must authorize an active session and issue a token for the same room and participant. The same native call and audio session stay in use through recovery. `call.on('connection', handler)` exposes both retry stages, and `call.mediaDiagnostics` reports track state and available startup and microphone metrics. Background execution and accessory routing remain subject to the device's operating system.

## Control media and audio output

| Action                                               | Call methods                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Share or stop sharing a microphone or camera         | `setMicrophone()`, `setCamera()`                                          |
| Switch between cameras                               | `switchCamera()`                                                          |
| Choose audio output in managed mode                  | `getAvailableAudioDevices()`, `setAudioDevice(id)`, `setSpeakerEnabled()` |
| Open the iOS audio route picker                      | `showAudioRoutePicker()`                                                  |
| Control incoming video or screen sharing             | `setParticipantVideo(identity, enabled)`, `setScreenShare(enabled)`       |
| Change the quality ceiling or inspect the connection | `setQuality()`, `getDiagnostics()`, `getConnectionInfo()`                 |

On Android, the list of audio outputs depends on the device and connected accessories. Read the list again when the user opens the audio menu. On iOS, use the system route picker for routes such as Bluetooth. Handle permission failures with a message that explains how to enable the microphone or camera in system settings.

Use managed audio for ordinary media rooms. If you use [`@duplex-sdk/telcom-adapter`](https://www.npmjs.com/package/@duplex-sdk/telcom-adapter), let that adapter initialize Duplex and manage audio. Choose the audio owner before the first call. A process that has initialized Duplex with one audio owner must keep using that mode.

## Troubleshooting

If every screen fails with `Property 'DOMException' doesn't exist`, upgrade to 0.2.1 or later, which installs the global before the media library loads. If you added your own `DOMException` polyfill for an earlier release, you can remove it. If the app cannot load native media, check that the plugin is registered and that you are running a new native build with the SDK installed. For `token_rejected`, ask your backend for fresh credentials. For connection problems, call `testNetwork({ url })` before joining or `getDiagnostics()` during the call. The pre-call test checks reachability and connection candidates. Use real calls on your target devices and networks to verify end-to-end media.

## Documentation and license

[Native SDK guide](https://github.com/majortyga/duplex-sdk/blob/main/docs/sdk/react-native.md) · [Expo calling example](https://github.com/majortyga/duplex-sdk/tree/main/examples/expo-calling) · [MIT license](https://github.com/majortyga/duplex-sdk/blob/main/LICENSE)
