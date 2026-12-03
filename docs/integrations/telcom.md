# Telcom adapter

`@duplex-sdk/telcom-adapter` coordinates system calling with an authenticated application backend. It exposes an invitation lifecycle for one-to-one calls. Use native media rooms for group calls. Hold and DTMF controls are disabled in the example.

The Telcom plugin sets a minimum of Android API 26 and iOS 16 for the pinned native module. It preserves higher application deployment targets. On Android the Telecom library selects the best available non-speaker route when speaker override is disabled. On iOS an app can open the system audio route picker.

After release, install `npx expo install @duplex-sdk/react-native @duplex-sdk/telcom-adapter`. The preview can be installed from the three packed npm artifacts. Add both Expo plugins and rebuild the development client.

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
