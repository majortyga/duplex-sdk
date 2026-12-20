# Telcom adapter

`@duplex-sdk/telcom-adapter` coordinates system calling with an authenticated application backend. It exposes an invitation lifecycle for one-to-one calls. Use native media rooms for group calls. Hold and DTMF controls are disabled in the example.

The Telcom plugin sets a minimum of Android API 26 and iOS 16 for the pinned native module, `@duplex-sdk/expo-callkit-telecom`. It preserves higher application deployment targets. That module is Duplex's fork of `expo-callkit-telecom` 1.0.1: it looks up react-native-webrtc's options class at runtime, so iOS apps link against the `@livekit/react-native-webrtc` 150 build that `@duplex-sdk/react-native` ships. Releases 0.2.0 and earlier of the adapter used upstream 1.0.1, which fails to link with `Undefined symbol: _OBJC_CLASS_$_WebRTCModuleOptions`. On Android the Telecom library selects the best available non-speaker route when speaker override is disabled. On iOS an app can open the system audio route picker.

After release, install `npx expo install @duplex-sdk/react-native @duplex-sdk/telcom-adapter`. The preview can be installed from the four packed npm artifacts: `@duplex-sdk/client`, `@duplex-sdk/react-native`, `@duplex-sdk/expo-callkit-telecom` and `@duplex-sdk/telcom-adapter`. Add both Expo plugins and rebuild the development client.

```json
{
  "expo": {
    "plugins": [
      "@duplex-sdk/react-native",
      [
        "@duplex-sdk/telcom-adapter",
        {
          "supportsVideo": true,
          "incomingCallTimeout": 45,
          "outgoingCallTimeout": 60,
          "includesCallsInRecents": false,
          "enableVoIPPush": true
        }
      ]
    ]
  }
}
```

```ts
import { createTelcomAdapter } from '@duplex-sdk/telcom-adapter'

const calling = createTelcomAdapter({
  createCall: (body) => api.post('/calls', body),
  getCall: (id) => api.get(`/calls/${id}`),
  acceptCall: (id) => api.post(`/calls/${id}/answer`),
  getCredentials: (id) => api.post(`/calls/${id}/token`),
  declineCall: (id) => api.post(`/calls/${id}/decline`),
  cancelCall: (id) => api.post(`/calls/${id}/cancel`),
  endCall: (id) => api.post(`/calls/${id}/end`),
  subscribeToCall: (id, update) => subscribeToYourBackend(id, update),
  deviceId,
  enableVoIPPush: true,
  registerDevice: (body) => api.post('/devices/voip', body),
  unregisterDevice: (id) => api.delete(`/devices/voip/${id}`),
})

await calling.initialize()
await calling.startCall({ recipientId: 'user_123', type: 'audio' })
```

Create the adapter once per authenticated session and initialize after restoring the session. `useTelcomCall(calling)` provides presentation state and call controls. `getSnapshot` and `subscribe` are available without hooks. `reconcile` checks authoritative state after a signaling interruption. Explicitly deregister the device on logout, then dispose the adapter and invalidate the application session.

The notification event ID deduplicates deliveries. The backend call ID authorizes actions. The native UUID targets the system UI. A separate answer request ID acknowledges media readiness. The adapter joins with the microphone off and lets the operating system activate audio after acknowledgment. Media reconnects through the shared Duplex call engine.

## VoIP delivery

- iOS needs a registered bundle identifier, Push Notifications capability, a signing profile with the matching APNs environment, and an APNs signing key with permission for the topic. Use the bundle identifier plus `.voip` as the topic. Keep the signing key on the example backend. APNs sends the `incomingCall` object. End requests use the app signaling stream and local timeout.
- Android needs a Firebase app for the application ID, a matching `google-services.json`, and an FCM HTTP v1 service account on the backend. The Android data message uses `messageType` plus a JSON-encoded `incomingCall` or `callEnded` value. The app should request notification permission on applicable Android versions. OS policy controls full-screen presentation.
- Delivery is best effort. The authenticated backend rejects stale, expired, and cancelled invitations even if the system notification was delayed. Cold-start recovery depends on native event delivery. A killed-process Android decline may need an app-supplied broadcast receiver configured with `androidEventReceiver`. System force-stop and force-quit need device-specific validation.

See the [example backend](../../examples/calling-backend/README.md) for credentials, signaling, and a device test sequence.

## Managed calling (Duplex rings the phone for you)

Instead of running your own signalling and push, use Duplex's managed calling:
your backend calls `POST /v1/calls` (or `duplex.calls.create` in
`@duplex-sdk/server`), Duplex pushes to the user's phones with credentials you
uploaded in the dashboard (**Mobile apps**), and the phone answers with
`POST /v1/calls/{id}/answer`. The step-by-step guide is in the API reference
under **Calling and push**. The SDK side is a `TelcomBackend` that calls your
backend, which calls Duplex; `registerDevice` then forwards the token.

### One phone, more than one product

`createServiceRouter` lets one app carry several products' calls (for example
your own and Frontdesk's) on one CallKit/Telecom stack and one push handler:

```ts
const backend = createServiceRouter({
  services: { duplex: yourBackend, frontdesk: frontdeskBackend },
  defaultService: 'duplex',
  // Register the token with both. Both must use the SAME Duplex user id.
  deviceServices: ['duplex', 'frontdesk'],
  deviceId,
  enableVoIPPush: true,
})
const calling = createTelcomAdapter(backend)
```

The push carries `metadata.service`; the adapter passes it to
`backend.getCall(id, { service })` so the right product answers. `deviceService`
(single) is still accepted; `deviceServices` takes precedence.

## Privacy

The Expo plugin merges a privacy manifest (Device ID and User ID, linked, no
tracking) and, with `supportsVideo: false`, removes the camera permission. See
[docs/privacy](../privacy/README.md).
