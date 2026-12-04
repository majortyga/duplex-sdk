# `@duplex-sdk/react`

React components and a hook, built on [`@duplex-sdk/client`](README.md). The
components exist so a working call takes ten lines - not so they become the only
way to build one. When they stop fitting, `useCall` is the same hook they are
written against, so there is no migration.

```bash
npm install @duplex-sdk/react
```

Works in React DOM and React Native.

## A working call

```jsx
import { CallProvider, CallGrid, CallAudio, CallControls } from '@duplex-sdk/react'
import '@duplex-sdk/react/styles.css' // optional - style the dpx- classes yourself instead

export function Call({ token, url }) {
  return (
    <CallProvider token={token} url={url} camera microphone>
      <CallGrid />
      <CallAudio />
      <CallControls />
    </CallProvider>
  )
}
```

**Keep `<CallAudio />` mounted even when no tiles are.** Audio has to keep
playing for someone scrolled out of view, and tying it to a visual component is
how people go silent.

## `useCall`

The hook the components are built on, and what you reach for when you want your
own layout. It owns exactly one thing: the lifecycle of a call and the roster it
produces.

```jsx
const {
  peers,
  me,
  others,
  state,
  leftReason,
  isCameraOn,
  isMicrophoneOn,
  canPlayAudio,
  audioMode,
  setCamera,
  setMicrophone,
  flipCamera,
  switchDevice,
  startAudio,
  sendMessage,
  leave,
  error,
  call,
} = useCall({ token, url, camera: true })
```

### Options

Everything [`CallOptions`](README.md#calloptions) accepts except `token` and
`url`, which are nullable here, plus two callbacks.

| Option            | Type                   | Default      | Notes                                                    |
| ----------------- | ---------------------- | ------------ | -------------------------------------------------------- |
| `token`           | string \| null         | **required** | **Null holds the hook idle** - useful while you fetch it |
| `url`             | string \| null         | **required** |                                                          |
| `camera`          | boolean                | `false`      |                                                          |
| `microphone`      | boolean                | `true`       |                                                          |
| `audio`           | `'auto'` \| `'manual'` | `'auto'`     |                                                          |
| `receiveVideo`    | boolean                | `true`       |                                                          |
| `forceRelay`      | boolean                | `false`      |                                                          |
| `audioProcessing` | object                 | all on       |                                                          |
| `onError`         | `(error) => void`      | -            |                                                          |
| `onMessage`       | `(message) => void`    | -            | Data messages from other participants                    |

Passing `token: null` is the idiomatic way to render the call UI before the
token has arrived - the hook sits in `'idle'` and joins as soon as you have one:

```jsx
const { data } = useSWR('/api/call-token', fetcher)
const callState = useCall({ token: data?.token ?? null, url: data?.url ?? null, camera: true })
```

### Result

| Field                                                                            | Type                      | Notes                                                           |
| -------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------- |
| `peers`                                                                          | `Peer[]`                  | Everyone, local first                                           |
| `me`                                                                             | `Peer` \| null            | You. Null before the call connects                              |
| `others`                                                                         | `Peer[]`                  | Everyone else - the common case for a grid                      |
| `state`                                                                          | `CallState` \| `'idle'`   | `'idle'` while `token` is null                                  |
| `leftReason`                                                                     | `LeftReason` \| null      | Why the call ended                                              |
| `isCameraOn` / `isMicrophoneOn`                                                  | boolean                   | What is actually live, not what was last requested              |
| `isScreenSharing`                                                                | boolean                   | Whether you are sharing your screen                             |
| `canPlayAudio`                                                                   | boolean                   | False while the browser is blocking autoplay                    |
| `audioMode`                                                                      | `'auto'` \| `'manual'`    |                                                                 |
| `setCamera` / `setMicrophone` / `setScreenShare` / `flipCamera` / `switchDevice` | functions                 | **These never reject** - failures land in `error` and `onError` |
| `startAudio`                                                                     | function                  | Call from a click or tap                                        |
| `sendMessage`                                                                    | function                  |                                                                 |
| `leave`                                                                          | function                  |                                                                 |
| `error`                                                                          | `DuplexCallError` \| null | Most recent error                                               |
| `call`                                                                           | `DuplexCall` \| null      | The underlying call, for anything the hook does not wrap        |

The control functions never reject, so `onClick={() => setMicrophone(false)}`
cannot produce an unhandled rejection. Watch `error` instead.

## Components

Every component is thin, unopinionated about layout, and takes `className`.

### `<CallProvider>`

Takes every `useCall` option plus `children`, runs the call, and publishes the
result on context. Everything else must be rendered inside it.

### `<CallGrid>`

Renders a `<VideoTile>` per peer.

| Prop         | Notes                                              |
| ------------ | -------------------------------------------------- |
| `className`  | Added to `dpx-grid`                                |
| `renderPeer` | `(peer) => ReactNode` - override the tile entirely |

```jsx
<CallGrid renderPeer={(peer) => <MyTile key={peer.identity} peer={peer} />} />
```

### `<VideoTile>`

| Prop          | Default               | Notes                           |
| ------------- | --------------------- | ------------------------------- |
| `peer`        | **required**          |                                 |
| `className`   |                       | Added to `dpx-tile`             |
| `placeholder` | the person's initials | Rendered when the camera is off |
| `showName`    | `true`                |                                 |

Gets `dpx-tile--speaking` while that peer is talking.

### `<CallAudio>` and `<PeerAudio>`

`<CallAudio />` plays every remote participant. `<PeerAudio peer={peer} />`
plays one, for per-person routing.

Neither renders anything visible. With the default `audio: 'auto'` the SDK
already plays remote audio, so these matter when you are using
`audio: 'manual'` - and `<CallAudio />` is still the safe thing to mount, since
it guarantees audio survives a tile unmounting.

### Controls

| Component                | Default label                |
| ------------------------ | ---------------------------- |
| `<MicrophoneButton>`     | `Mute` / `Unmute`            |
| `<CameraButton>`         | `Stop video` / `Start video` |
| `<FlipCameraButton>`     | `Flip camera`                |
| `<LeaveButton onLeave?>` | `Leave`                      |
| `<StartAudioButton>`     | `Tap to hear the call`       |

Each takes `className` and `children`; `children` replaces the label.

```jsx
<MicrophoneButton>
  <MicIcon />
</MicrophoneButton>
```

`<CallControls onLeave?>` renders the usual set together in a `dpx-controls`
wrapper.

`<StartAudioButton>` renders **only when the browser is blocking autoplay**, so
you can leave it mounted permanently and it appears exactly when it is needed.

### `useCallContext()`

The `useCall` result from the nearest `<CallProvider>`. Throws outside one.

```jsx
function ParticipantCount() {
  const { peers } = useCallContext()
  return <span>{peers.length} on the call</span>
}
```

## Styling

Import `@duplex-sdk/react/styles.css` for the default look, or leave it out and
style the class names yourself:

| Class                | On                                   |
| -------------------- | ------------------------------------ |
| `dpx-grid`           | `<CallGrid>`                         |
| `dpx-tile`           | `<VideoTile>`                        |
| `dpx-tile--speaking` | A tile whose peer is talking         |
| `dpx-controls`       | `<CallControls>`                     |
| `dpx-btn`            | Every control button                 |
| `dpx-btn--off`       | A muted microphone or stopped camera |
| `dpx-btn--leave`     | `<LeaveButton>`                      |
| `dpx-btn--audio`     | `<StartAudioButton>`                 |

## Dropping down

The components and the hook are the same call. Replacing `<CallGrid>` with your
own markup changes nothing else:

```jsx
function Call({ token, url }) {
  const { others, me, isMicrophoneOn, setMicrophone, leave } = useCall({
    token,
    url,
    camera: true,
  })

  return (
    <div className="my-layout">
      {others.map((peer) => (
        <MyTile key={peer.identity} peer={peer} />
      ))}
      {me && <MySelfView peer={me} />}

      <button onClick={() => setMicrophone(!isMicrophoneOn)}>
        {isMicrophoneOn ? 'Mute' : 'Unmute'}
      </button>
      <button onClick={leave}>Leave</button>
    </div>
  )
}
```

When you write your own tile, attach tracks with an effect keyed on the
**track**, not the peer - see
[showing people](README.md#showing-people) for why that matters.
