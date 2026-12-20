# @duplex-sdk/telcom-adapter

Add one-to-one system calling to an Expo app that uses Duplex. The adapter connects your app's invitations and Duplex media rooms to CallKit on iOS and Android Telecom. It handles system actions such as answering and ending a call. Your backend decides who is calling, who can answer, and when to issue media credentials.

For ordinary rooms or group calls, use [`@duplex-sdk/react-native`](https://www.npmjs.com/package/@duplex-sdk/react-native).

## Installation

```bash
npm install @duplex-sdk/react-native @duplex-sdk/telcom-adapter
```

Use Expo SDK 55, React 19.2.0, and React Native 0.83.10 or a later patch in the 0.83 series. The adapter installs its native CallKit and Telecom module, `@duplex-sdk/expo-callkit-telecom`, for you. Do not also install the upstream `expo-callkit-telecom` package, because both provide the same native module. The native module requires iOS 16 or later or Android API 26 or later. Use a native development build on a physical device to test system calling. Expo Go does not contain the native modules this package requires.

## Configure and build your app

Add both packages to the `expo.plugins` array in your Expo config.

```json
{
  "expo": {
    "plugins": [
      "@duplex-sdk/react-native",
      [
        "@duplex-sdk/telcom-adapter",
        {
          "supportsVideo": true,
          "includesCallsInRecents": false,
          "enableVoIPPush": false
        }
      ]
    ]
  }
}
```

Set `supportsVideo` to match the kinds of calls your app offers. On iOS, `includesCallsInRecents` controls whether CallKit can show calls in the system Recents list. The incoming, outgoing, and answer fulfillment timeouts default to 45, 60, and 30 seconds. Set `incomingCallTimeout`, `outgoingCallTimeout`, or `fulfillAnswerCallTimeout` if you need a different value. Keep the incoming timeout consistent with how long your backend accepts an invitation.

Run `npx expo prebuild` to apply the configuration. Rebuild with `npx expo run:android` or, on macOS with Xcode, `npx expo run:ios`. If you change the plugin options, apply the configuration and rebuild again.

Let the adapter initialize Duplex so the operating system can manage call audio. Initialize it before any other code in your app starts a Duplex call in managed audio mode.

## Connect your backend

You can use your own HTTP endpoints and realtime service. The adapter calls the functions you pass when you create it. The route names below are examples from the Duplex calling backend. Your application can use different paths.

| Backend functions                      | What your app should do                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `createCall`, `getCall`                | Create an invitation for the authorized caller and recipient, or return an invitation the current user is allowed to see |
| `acceptCall`                           | Confirm that this user can answer, check that the invitation is still open, and return the updated invitation            |
| `getCredentials`                       | Return the media `token` and `url` for the authorized user after the call is accepted                                    |
| `declineCall`, `cancelCall`, `endCall` | Record the decision and notify the other participant. Handle retries without applying the same action twice              |
| `subscribeToCall`                      | Send updated invitation records to the listener and return a function that stops the subscription                        |
| `getIncomingCall`                      | Optionally find a pending incoming invitation for the signed-in user when the app reconciles                             |
| `registerDevice`, `unregisterDevice`   | Store or remove the current installation's push registration when push is enabled                                        |

A `CallInvitation` contains your backend's call ID, a separate event ID, caller and recipient records, the call type, its state, and start and expiry timestamps. Return ISO 8601 strings for the timestamps. Use the backend call ID for the API and keep it stable as state changes. Have your backend reject an expired or cancelled invitation and decide which device wins if a recipient answers on two devices. Use [`@duplex-sdk/server`](https://www.npmjs.com/package/@duplex-sdk/server) from the backend to create media rooms and issue tokens.

The following example connects the adapter to an authenticated request helper and a call subscription supplied by your app. The request helper should send your normal session credentials, reject failed HTTP responses, and handle endpoints that return an empty response.

```ts
import {
  createTelcomAdapter,
  type CallInvitation,
  type TelcomBackend,
} from '@duplex-sdk/telcom-adapter'

type Options = {
  request: <T>(path: string, method?: 'GET' | 'POST' | 'DELETE', body?: unknown) => Promise<T>
  subscribe: TelcomBackend['subscribeToCall']
  userId: string
  deviceId: string
  enableVoIPPush?: boolean
}

export function createCalling({
  request,
  subscribe,
  userId,
  deviceId,
  enableVoIPPush = false,
}: Options) {
  const path = (id: string) => '/calls/' + encodeURIComponent(id)

  return createTelcomAdapter({
    deviceId,
    enableVoIPPush,
    createCall: (body) => request('/calls', 'POST', body),
    getCall: (id) => request(path(id)),
    acceptCall: (id) => request(path(id) + '/answer', 'POST'),
    getCredentials: (id) => request(path(id) + '/token', 'POST'),
    declineCall: (id) => request<void>(path(id) + '/decline', 'POST'),
    cancelCall: (id) => request<void>(path(id) + '/cancel', 'POST'),
    endCall: (id) => request<void>(path(id) + '/end', 'POST'),
    subscribeToCall: subscribe,
    async getIncomingCall() {
      const call = await request<CallInvitation | null>('/calls/active')
      return call?.recipient.id === userId && call.state === 'ringing' ? call : null
    },
    registerDevice: (device) => request<void>('/devices/voip', 'POST', device),
    unregisterDevice: (id) => request<void>('/devices/voip/' + encodeURIComponent(id), 'DELETE'),
  })
}
```

Create one adapter after restoring or starting the signed-in session, then call `await calling.initialize()`. Keep the same instance while that session lasts. When you sign out, call `await calling.unregisterDevice()` if you registered for push, and `await calling.dispose()` to release listeners and end the active call. Use `calling.reconcile()` to fetch the current call state after restoring your app's connection to the backend. [Example backend with HTTP and event-stream endpoints](https://github.com/majortyga/duplex-sdk/tree/main/examples/calling-backend)

## Start, answer, or end a call

Call `startCall({ recipientId, type: 'audio' })` for a voice call or set `type: 'video'` for a video call. Use a stable `requestId` if you need to repeat the same call request safely and your backend supports that behavior. The adapter saves the active call state and responds to actions from the system's call screen. You can also add your own in-app controls.

```tsx
import { Alert, Button, Text, View } from 'react-native'
import { type TelcomAdapter, useTelcomCall } from '@duplex-sdk/telcom-adapter'

export function CallControls({
  calling,
  recipientId,
}: {
  calling: TelcomAdapter
  recipientId: string
}) {
  const call = useTelcomCall(calling)

  function run(action: () => Promise<unknown>) {
    void action().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Try again.'
      Alert.alert('Call action failed', message)
    })
  }

  if (call.state === 'incoming') {
    return (
      <View>
        <Text>{call.caller?.displayName ?? 'Incoming call'}</Text>
        <Button title="Answer" onPress={() => run(() => call.answer())} />
        <Button title="Decline" onPress={() => run(call.decline)} />
      </View>
    )
  }

  if (calling.getActiveCall() && call.state !== 'ending') {
    return (
      <View>
        <Text>{call.error ?? call.state}</Text>
        {call.state === 'connected' && (
          <Button title={call.isMuted ? 'Unmute' : 'Mute'} onPress={() => run(call.toggleMute)} />
        )}
        <Button title="End call" onPress={() => run(call.hangUp)} />
      </View>
    )
  }

  return (
    <View>
      <Text>{call.error ?? call.state}</Text>
      <Button
        title="Start voice call"
        disabled={call.state === 'ending'}
        onPress={() => run(() => calling.startCall({ recipientId, type: 'audio' }))}
      />
    </View>
  )
}
```

The in-app `answer()` defaults to leaving the camera off. For a video invitation, use `answer({ camera: true })` when the user chooses to share video. Read `participants` from the hook and pass a participant's camera to `DuplexVideoView` from `@duplex-sdk/react-native`. Use `currentAudioDevice` to show the selected output, `toggleSpeaker()` to change speaker mode, and `showAudioRoutePicker()` on iOS. On Android, switching away from the speaker lets Telecom choose an available route.

## Receive calls with push notifications

After the basic call flow works, set `enableVoIPPush: true` in both your plugin options and adapter configuration, then rebuild. Keep a stable ID for each installed copy of your app. When the system provides a token, the adapter calls `registerDevice` with that ID, the token, and its transport type. Associate the registration with the authenticated user on your backend and remove it when the user signs out.

- **iOS** uses APNs VoIP push. Configure Push Notifications for your bundle identifier and match the delivery environment to the signed app. Send to the bundle identifier with `.voip` appended as the APNs topic. Include the invitation under `incomingCall` in the payload.
- **Android** uses Firebase Cloud Messaging. Configure the matching Firebase Android app and include its `google-services.json` in your native build setup. The data message uses `messageType` and a JSON string under the corresponding `incomingCall` or `callEnded` key. Request notification permission where required.

Keep APNs signing keys and Firebase service credentials on the backend. A push carries invitation details. The app retrieves media credentials from your authenticated backend after acceptance. Test foreground, background, and locked-device calling on your target devices. Force-stop and force-quit behavior depends on the operating system. [Push payloads and platform setup](https://github.com/majortyga/duplex-sdk/blob/main/docs/integrations/telcom.md)

## App Store and Google Play requirements

The store declarations belong to your app: you answer App Store Connect's privacy questions and Google Play's Data safety form, and you are the only one who knows everything your app collects. The adapter's plugin sets up the parts it can, and this section lists what is left. None of it is a promise of approval.

**iOS privacy manifest.** Apple requires a `PrivacyInfo.xcprivacy`. By default the plugin merges two declarations into yours at prebuild: _Device ID_ (the push token and installation ID registered with your backend) and _User ID_ (the ID sent so a call reaches the right person), both linked to the user, used for app functionality, and not for tracking. It declares no required-reason API, because neither this package nor the native calling module calls one. Set `privacyManifest: false` if you manage the file yourself. Add what the plugin cannot know: recorded call audio is _Audio Data_, for example. Run **Product → Archive → Generate Privacy Report** in Xcode to see the combined result with your other SDKs.

**iOS rules for calls.** Every VoIP push must be reported to CallKit, and VoIP pushes are only for calls. Do not send one for anything else, and do not use one to hang up another phone. Keep a camera usage string in your Info.plist even for audio-only apps if App Store Connect reports a missing purpose string (ITMS-90683), because the WebRTC framework references the camera API. Ask for the microphone when a call is first placed or answered.

**Android permissions.** The native module declares `MANAGE_OWN_CALLS`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `CAMERA`, `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_PHONE_CALL`. With `supportsVideo: false` the plugin removes `CAMERA`, so an audio-only app does not ship a permission it never uses. In Play Console, complete the _Foreground service_ declaration for the phone-call type and the _Full-screen intent_ declaration, which Google limits to apps whose core feature is calling or alarms, and describe both in your Data safety answers. Request `POST_NOTIFICATIONS` at a moment that makes sense to the user on Android 13 and later.

**Disclose in your privacy policy** that you process push tokens, user identifiers and call metadata, and call audio if you record. Delete device registrations on sign-out and on account deletion.

## Documentation and license

[Telcom integration guide](https://github.com/majortyga/duplex-sdk/blob/main/docs/integrations/telcom.md) · [Expo calling example](https://github.com/majortyga/duplex-sdk/tree/main/examples/expo-calling) · [MIT license](https://github.com/majortyga/duplex-sdk/blob/main/LICENSE)
