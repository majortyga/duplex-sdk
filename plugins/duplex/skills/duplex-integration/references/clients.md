# Clients: joining a call

Every client takes the same `token` and `url` from the backend endpoint. Confirm
exports against `read_doc sdk-react`, `sdk-client` or `sdk-react-native`.

| App                       | Package                      | Start with                                                                               |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------- |
| React web                 | `@duplex-sdk/react`          | `CallProvider`, `CallGrid`, `CallAudio`, `CallControls`; `useCall` when you outgrow them |
| Any web                   | `@duplex-sdk/client`         | `joinCall({ token, url, camera, microphone })`                                           |
| Expo / React Native       | `@duplex-sdk/react-native`   | `useCall`, `DuplexVideoView`, `initializeDuplex`                                         |
| Ringing like a phone call | `@duplex-sdk/telcom-adapter` | CallKit / Android Telecom, VoIP push                                                     |

## Things people get wrong

- **Remote audio must be attached.** Video tiles do not play sound. With the
  React kit, render `CallAudio`; with the client, attach each remote microphone
  track to an `<audio>` element. Never attach the _local_ microphone: you hear yourself.
- **Browsers need a user gesture** to start audio. Join from a click, not on load.
- **HTTPS is required** for camera and microphone, except on `localhost`.
- **Fetch the token at join time**, not at page load: it expires.
- **Handle the failure path**: a rejected token, a refused microphone and a bad
  network each surface as a `DuplexCallError` with a code. Show a message that
  says what to do (allow the microphone), not the raw error.
- **Clean up on leave**: call the SDK's leave/disconnect on unmount, or the room
  stays occupied until its empty timeout.
- **Screen sharing** is a token option and a client call. If the share button
  does nothing, check the token was minted with `screen_share` allowed.
- **React Native**: set up the audio session (`initializeDuplex({ audioSession: 'managed' })`)
  once at start-up, and request camera and microphone permission before joining.
