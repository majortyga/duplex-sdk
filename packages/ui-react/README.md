# @duplex-sdk/react

Add a voice or video call screen to a React web app. This package provides a participant grid, video tiles, microphone and camera buttons, and a hook for building your own interface. It uses the Duplex browser SDK for the connection.

## Installation

```bash
npm install @duplex-sdk/react
```

Use React and React DOM 18 or later, with matching versions in your app. The package includes TypeScript declarations and installs the Duplex browser SDK as a dependency. Use a WebRTC-capable browser on HTTPS or `localhost` for microphone and camera access.

## Get credentials from your backend

Your backend creates a room and checks who can join. Use [`@duplex-sdk/server`](https://www.npmjs.com/package/@duplex-sdk/server) to issue a short-lived token for each participant, then send the browser the `token` and media `url` from that response. Keep the project API key on your server.

This example assumes your app has already requested those two fields from its authenticated join endpoint. You can pass `null` for either field while your app waits for credentials. The call stays idle until both fields are available.

## Add a call screen

`CallProvider` starts the call and shares its state with the components inside it. `CallGrid` shows each participant, and `CallControls` includes microphone, camera, leave, and an audio playback button that appears when the browser requires a click.

```tsx
'use client'

import { CallControls, CallGrid, CallProvider, useCallContext } from '@duplex-sdk/react'
import '@duplex-sdk/react/styles.css'

type CallScreenProps = {
  token: string | null
  url: string | null
  onLeave: () => void
}

function CallStatus() {
  const { state, error } = useCallContext()

  if (error) return <p role="status">{error.message}</p>
  if (state === 'idle') return <p role="status">Waiting for call details…</p>
  if (state === 'connecting') return <p role="status">Connecting…</p>
  if (state === 'reconnecting') return <p role="status">Reconnecting…</p>
  if (state === 'left') return <p role="status">Call ended.</p>

  return <p role="status">Connected.</p>
}

export function CallScreen({ token, url, onLeave }: CallScreenProps) {
  return (
    <CallProvider token={token} url={url} microphone camera={false}>
      <CallStatus />
      <CallGrid />
      <CallControls onLeave={onLeave} />
    </CallProvider>
  )
}
```

The example requests microphone access and starts with the camera off. Mount the screen when the person chooses to join. Use `onLeave` to return to the previous screen after disconnecting. The provider also leaves when it unmounts.

In Next.js, put the call screen inside a client component, as shown by `'use client'`. Import the stylesheet where your framework allows global CSS, such as the app layout if needed.

## Choose components and audio playback

| Component                                         | Use it to                                                                                 |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `CallProvider`, `useCallContext()`                | Share one call and read its state from a child component                                  |
| `CallGrid`                                        | Lay out participants. Pass `renderPeer` to render your own tile for each person           |
| `VideoTile`                                       | Show one participant's video and name. Use `placeholder` and `showName` to customize it   |
| `CallControls`                                    | Add the standard controls in one row                                                      |
| `MicrophoneButton`, `CameraButton`, `LeaveButton` | Place individual controls in your own layout                                              |
| `StartAudioButton`, `FlipCameraButton`            | Resume audio after an autoplay block or switch cameras on a device that has more than one |
| `CallAudio`, `PeerAudio`                          | Render remote audio when using manual playback                                            |

Automatic audio playback is the default. Include `CallControls` or `StartAudioButton` so the user can resume audio when the browser blocks it. For a layout that manages audio elements itself, set `audio="manual"` on the provider and render `CallAudio` once. Keep it mounted while the call is active so scrolling a participant's video offscreen leaves their audio playing. Use `PeerAudio` if you need to place audio for individual remote participants instead.

## Build a call screen with the hook

Use `useCall()` to manage the connection in your own component. It gives you the current call state, participants, device state, controls, and any error. A provider already owns a call, so use `useCallContext()` inside its children when you want to share that same connection.

```tsx
'use client'

import { useCall, VideoTile } from '@duplex-sdk/react'

export function CustomCall({ token, url }: { token: string | null; url: string | null }) {
  const call = useCall({ token, url, microphone: true, camera: false })

  return (
    <section aria-label="Call">
      <p role="status">{call.error?.message ?? call.state}</p>
      {call.others.map((peer) => (
        <VideoTile key={peer.identity} peer={peer} />
      ))}
      {!call.canPlayAudio && (
        <button type="button" onClick={() => void call.startAudio()}>
          Play call audio
        </button>
      )}
      <button
        type="button"
        disabled={call.state !== 'connected'}
        onClick={() => void call.setMicrophone(!call.isMicrophoneOn)}
      >
        {call.isMicrophoneOn ? 'Mute' : 'Unmute'}
      </button>
      <button type="button" onClick={() => void call.leave()}>
        Leave call
      </button>
    </section>
  )
}
```

Use `me` for the local participant and `others` for everyone else. Read `leftReason` after the state becomes `left` to choose the right message. The hook reports control errors through `error` and the optional `onError` callback. Use the underlying `call` when you need advanced browser SDK methods such as `getDiagnostics()`.

## Style the controls and tiles

Import `@duplex-sdk/react/styles.css` for the default appearance. You can style the exported class names, such as `.dpx-grid`, `.dpx-tile`, `.dpx-controls`, and `.dpx-btn`, or write your own stylesheet. Define CSS custom properties after the default stylesheet to override its values.

```css
.dpx-grid {
  --dpx-radius: 16px;
  --dpx-gap: 8px;
  --dpx-surface: #101820;
  --dpx-accent: #67baf4;
}
```

## Documentation and license

[React web integration guide](https://github.com/majortyga/duplex-sdk/blob/main/docs/sdk/react.md) · [Browser SDK](https://www.npmjs.com/package/@duplex-sdk/client) · [MIT license](https://github.com/majortyga/duplex-sdk/blob/main/LICENSE)
