# `@duplex-sdk/client`

The call itself: join, camera, microphone, leave, plus a list of people and
their tracks. For native mobile applications, see [React Native](#react-native).

```bash
npm install @duplex-sdk/client
```

Building a React app? [`@duplex-sdk/react`](react.md) gives you a working call in
ten lines and is built on this package - you can drop down to it later without
migrating anything.

## Contents

- [Joining a call](#joining-a-call)
- [`CallOptions`](#calloptions)
- [Showing people](#showing-people)
- [`Peer`](#peer) · [`PeerTrack`](#peertrack)
- [Events](#events)
- [Controls](#controls)
- [Audio autoplay](#audio-autoplay)
- [Devices](#devices)
- [Data messages](#data-messages)
- [Quality profiles](#quality-profiles)
- [Connection diagnostics](#connection-diagnostics)
- [Pre-call network test](#pre-call-network-test)
- [Errors](#errors)
- [React Native](#react-native)

## Joining a call

Your backend mints a [token](https://api.duplex.ng/docs); the client joins with it.

```js
import { joinCall } from '@duplex-sdk/client'

const { token, url } = await fetch('/api/call-token').then((r) => r.json())

const call = await joinCall({ token, url, camera: true, microphone: true })
```

`joinCall(options): Promise<DuplexCall>` resolves once connected and throws a
[`DuplexCallError`](#errors) if it cannot connect.

Everything a real-time transport usually makes you configure - adaptive
quality, layer selection, relay fallback, reconnection, remote audio playback -
is decided for you. There is one right answer for a call product, and making
each customer rediscover it is not a feature.

## `CallOptions`

| Option                  | Type                   | Default      | Notes                                                                   |
| ----------------------- | ---------------------- | ------------ | ----------------------------------------------------------------------- |
| `token`                 | string                 | **required** | From `POST /v1/tokens`                                                  |
| `url`                   | string                 | **required** | From the same response                                                  |
| `camera`                | boolean                | `false`      | Publish the camera on join. Off by default - ask before taking a camera |
| `microphone`            | boolean                | `true`       | Publish the microphone on join                                          |
| `audio`                 | `'auto'` \| `'manual'` | `'auto'`     | Remote audio playback. See [below](#audio-autoplay)                     |
| `receiveVideo`          | boolean                | profile      | `false` makes an audio-only client that never downloads video           |
| `forceRelay`            | boolean                | `false`      | Send all media through TURN                                             |
| `audioProcessing`       | object                 | all on       | `{ echoCancellation, noiseSuppression, autoGainControl }`               |
| `quality`               | profile name           | `'auto'`     | The bandwidth ceiling. See [quality profiles](#quality-profiles)        |
| `audioFirst`            | boolean \| object      | `true`       | Suspend video when audio suffers. See below                             |
| `healthThresholds`      | object                 | see below    | Where each health grade begins                                          |
| `diagnosticsIntervalMs` | number                 | `2000`       | How often stats are sampled                                             |

`receiveVideo: false` is the right choice for a voice product on metered mobile
data: the client never downloads video at all, rather than downloading and
discarding it. It defaults to whatever the quality profile says - `false` for
`audio-saver`, `true` otherwise.

`audioFirst` gives audio priority by suspending the camera after eight seconds
of poor network health, measured audio loss above 2%, audio jitter above
60 ms, or estimated upstream bandwidth below 150 kbps. The camera returns
after 20 seconds of measured recovery. An upstream estimate below 200 kbps
while the camera is off doubles the delay before testing video again. This
gives the SDK a chance to recover if the estimate stops updating without
video traffic. The SDK only restores video it suspended. Pass
`{ suspendAfterMs, restoreAfterMs }` to change the delays or `false` to leave
video adaptation to the transport.

Listen for `videoSuspended` and tell the person why their camera went off.
Without that it reads as a bug in your application.

`forceRelay: true` is slower and costlier, so it is off by default. Turn it on
to verify TURN works end to end, or for networks that let nothing else through.

`audioProcessing` defaults are all on, which is right for speech. Turn
`noiseSuppression` and `autoGainControl` off if you are recording music.

## Showing people

The SDK gives you the people on the call and their tracks. It does not give you
markup - every product lays a call out differently, and an SDK that ships
components is one you end up fighting. Attaching a track is a single DOM call.

```js
call.on('peers', (peers) => {
  for (const peer of peers) {
    const tile = tileFor(peer.identity) // your function

    // Null while the camera is off - render an avatar instead.
    peer.camera?.attach(tile.querySelector('video'))

    // Never attach your own microphone: that is a feedback loop.
    if (!peer.isLocal) peer.microphone?.attach(tile.querySelector('audio'))
  }
})
```

In React, attach in an effect and detach on cleanup, so a re-render cannot leave
a stale element bound to the track:

```jsx
function Tile({ peer }) {
  const video = useRef(null)

  useEffect(() => {
    const camera = peer.camera
    if (!camera || !video.current) return
    camera.attach(video.current)
    return () => camera.detach(video.current)
  }, [peer.camera])

  return (
    <div className={peer.speaking ? 'tile speaking' : 'tile'}>
      {peer.camera ? (
        <video ref={video} autoPlay playsInline muted={peer.isLocal} />
      ) : (
        <Avatar name={peer.name ?? peer.identity} />
      )}
      <span>{peer.name ?? peer.identity}</span>
    </div>
  )
}
```

Depend on `peer.camera`, not on `peer`. The SDK keeps **one wrapper per
underlying track**, so `peer.camera` is referentially stable while the track is;
`peer` itself is rebuilt on every roster change - including every time someone
starts or stops speaking. Keying the effect on `peer` would detach and reattach
the element several times a second and visibly stutter the video.

## `Peer`

| Field               | Type                                                             | Notes                                                            |
| ------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `identity`          | string                                                           | The identity you passed to `POST /v1/tokens`                     |
| `name`              | string \| null                                                   | Display name                                                     |
| `isLocal`           | boolean                                                          | True for the person using this browser                           |
| `speaking`          | boolean                                                          | True while they are talking - use it for the active-speaker ring |
| `connectionQuality` | `'excellent'` \| `'good'` \| `'poor'` \| `'lost'` \| `'unknown'` | The media network's view of their link                           |
| `camera`            | `PeerTrack` \| null                                              | Null while the camera is off                                     |
| `microphone`        | `PeerTrack` \| null                                              | Null while muted                                                 |

`call.peers` is everyone, local participant first.

## `PeerTrack`

| Member             | Notes                                                |
| ------------------ | ---------------------------------------------------- |
| `kind`             | `'audio'` or `'video'`                               |
| `attach(element)`  | Bind to a `<video>` or `<audio>` element             |
| `detach(element?)` | Unbind. Omit the element to detach from all of them  |
| `mediaStreamTrack` | The underlying W3C track - the portable escape hatch |

Use `mediaStreamTrack` to wrap the track in a `MediaStream` for React Native's
`RTCView`, or to feed it to your own processing.

## Events

`call.on(event, listener)` returns an **unsubscribe function**.

| Event            | Argument           | Fires when                                                                    |
| ---------------- | ------------------ | ----------------------------------------------------------------------------- |
| `peers`          | `Peer[]`           | The roster changed: someone joined, left, muted, spoke, or turned a camera on |
| `state`          | `CallState`        | The connection state changed                                                  |
| `error`          | `DuplexCallError`  | Something failed after joining                                                |
| `audio`          | `boolean`          | Whether remote audio is allowed to play                                       |
| `message`        | `CallMessage`      | A data message arrived                                                        |
| `health`         | `ConnectionHealth` | The measured grade of this device's link changed                              |
| `videoSuspended` | `boolean`          | Video was suspended to protect audio, or restored                             |

```js
const off = call.on('peers', render)
// later
off()
```

`peers` fires on **every** roster change, active-speaker changes included - that
is several times a second during a conversation. Render from it, but do not do
expensive work in it.

### `CallState`

`'connecting'` → `'connected'` → (`'reconnecting'` ↔ `'connected'`) → `'left'`

LiveKit attempts transport reconnection automatically. Keep the call object
and show a reconnecting indicator while it works.

Once `state` is `'left'`, `call.leftReason` says why:

| `leftReason`         | Means                                           |
| -------------------- | ----------------------------------------------- |
| `you_left`           | You called `leave()`                            |
| `removed`            | `DELETE /v1/rooms/{id}/participants/{identity}` |
| `room_ended`         | The room closed                                 |
| `duplicate_identity` | Someone joined with the same identity           |
| `connection_lost`    | The network gave up                             |

```js
call.on('state', (state) => {
  if (state === 'left' && call.leftReason === 'connection_lost') showRetry()
})
```

### Fresh-token recovery

Use the same `callId` that your application uses to track the logical call.
The browser and React Native `joinCall` functions both accept `recovery`.
The callback requests a fresh token from your authenticated backend only
after LiveKit has exhausted transport recovery.

```ts
const call = await joinCall({
  token,
  url,
  callId,
  recovery: {
    deadlineMs: 60_000,
    maxAttempts: 3,
    async getToken({ callId, signal }) {
      const response = await fetch(`/api/calls/${encodeURIComponent(callId!)}/rejoin`, {
        method: 'POST',
        signal,
      })
      if ([401, 403, 404, 410].includes(response.status)) return null
      if (!response.ok) throw new Error('The credential service is unavailable')
      return (await response.json()).token
    },
  },
})
call.on('connection', ({ phase, recoverable }) => updateCallStatus(phase, recoverable))
```

The example's application endpoint checks that the caller still owns an
active session and returns a token for the original room and participant.
Use your database to authorize that decision. `null` ends recovery. The
SDK retains the call object, microphone and camera choices, and applicable
device selections. Screen sharing requires a new user action. Ending the
call, removing the participant, closing the room, or a duplicate-identity
disconnect cancels recovery.

`call.connectionStatus` and the `connection` event distinguish `connecting`,
`connected`, `degraded`, `reconnecting`, `recovering`, `disconnected` and
`ended`. The legacy `state` event uses `reconnecting` for both retry stages.
`call.mediaDiagnostics` and `getDiagnostics().media` report track state,
observable microphone interruptions, and time to first publication or
subscription. A missing timing is `null`. Playback and decodable audio
should be confirmed with a media test.

## Controls

| Method               | Notes                                                                                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setCamera(on)`      | Publishing video steps this person to the ₦0.30 rate                                                                                                                                                                                                       |
| `setMicrophone(on)`  | Mute and unmute                                                                                                                                                                                                                                            |
| `setScreenShare(on)` | Browser only. Resolves to whether you are now sharing; closing the picker is not an error. Needs a click or tap, and a token with `screen_share` on (the default). Captured and sent no higher than the call's [quality profile](#quality-profiles) allows |
| `flipCamera()`       | Front ↔ back. A no-op while the camera is off, except that the next `setCamera(true)` uses it                                                                                                                                                              |
| `leave()`            | Stops the meter for them. Safe to call more than once                                                                                                                                                                                                      |

```js
await call.setMicrophone(false)
await call.setCamera(true)
await call.leave()
```

| Getter                          | Notes                                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `peers`                         | Everyone, local first                                                                                |
| `state`                         | Current `CallState`                                                                                  |
| `leftReason`                    | Null until `state` is `'left'`                                                                       |
| `isCameraOn` / `isMicrophoneOn` | What is actually live, not what was last requested                                                   |
| `isScreenSharing`               | Whether you are sharing right now, including after the browser's own "Stop sharing"                  |
| `canShareScreen`                | Whether this browser can capture a screen and the token allows it. Use it to show or hide the button |
| `canPlayAudio`                  | See below                                                                                            |

## Audio autoplay

With the default `audio: 'auto'`, the SDK plays everyone's audio for you - via
hidden `<audio>` elements on the web, and through the native stack on React
Native. You render nothing to hear the call.

Browsers block autoplay until the person has interacted with the page. When that
happens the `audio` event reports `false`:

```js
call.on('audio', (canPlay) => {
  if (!canPlay) showButton('Tap to hear the call', () => call.startAudio())
})
```

`startAudio()` **must** be called from a click or tap handler - that is the
interaction the browser is waiting for.

With `audio: 'manual'`, nothing plays until you attach each `peer.microphone`
yourself. Use it when you need per-person volume or your own routing.

## Devices

```js
const mics = await call.listDevices('audioinput')
await call.switchDevice('audioinput', mics[0].deviceId)
```

`listDevices(kind)` takes `'audioinput'`, `'videoinput'` or `'audiooutput'` and
returns `{ deviceId, label, kind }[]`. **Labels are empty until permission has
been granted** - so list devices after joining, not before, or build a picker
that fills in its labels once the call starts.

`switchDevice` changes the camera, microphone, or (on the web) the speaker.

## Data messages

```js
await call.sendMessage('👍', { topic: 'reactions' })
await call.sendMessage(bytes, { to: ['driver-77'], reliable: false })

call.on('message', (message) => {
  if (message.topic === 'reactions') showReaction(message.from, message.text())
})
```

| Option     | Default  | Notes                                                             |
| ---------- | -------- | ----------------------------------------------------------------- |
| `reliable` | `true`   | Unreliable is for high-rate, droppable data like cursor positions |
| `topic`    | -        | Your own channel name                                             |
| `to`       | everyone | Identities to deliver to                                          |

A `CallMessage` carries `from` (the sender's identity, or null when the server
sent it), `topic`, `payload` (`Uint8Array`) and `text()` to decode it as UTF-8.

## Quality profiles

A profile is a **ceiling, not a target**. WebRTC's own bandwidth estimator,
plus simulcast and dynacast, move quality up and down continuously and far
faster than application code can react. What is useful for an SDK to decide is
how much it is ever allowed to ask for; writing a second bitrate controller on
top of the first produces two controllers fighting.

| Profile       | Video            | Audio   | Ceiling   | For                                |
| ------------- | ---------------- | ------- | --------- | ---------------------------------- |
| `audio-saver` | none             | 12 kbps | ~12 kbps  | Extremely limited bandwidth        |
| `low`         | 320×180 @20fps   | 24 kbps | ~184 kbps | Poor mobile internet               |
| `balanced`    | 640×360 @20fps   | 24 kbps | ~474 kbps | Normal mobile connectivity         |
| `high`        | 1280×720 @30fps  | 48 kbps | ~1.7 Mbps | Stable broadband                   |
| `hd`          | 1920×1080 @30fps | 96 kbps | ~3.1 Mbps | High-quality video communication   |
| `auto`        | up to 1280×720   | 24 kbps | ~1.7 Mbps | Network-adaptive - **the default** |

```js
const call = await joinCall({ token, url, quality: 'low' })
await call.setQuality('balanced') // mid-call; restarts the camera track
```

`listQualityProfiles()` returns the whole table as data, for a settings screen.

### Screen sharing

A shared screen has its own ceiling per profile, because it is a different
problem from a face: it is mostly still, so frames are wasted and sharpness is
not. Left alone, a browser share would be captured at 1080p30 and sent at up to
2.5 Mbps whatever the profile - more than many uplinks carry, so the picture
lags and the microphone sharing that uplink stutters.

| Profile       | Screen share     | Ceiling  |
| ------------- | ---------------- | -------- |
| `audio-saver` | 640×360 @3fps    | 200 kbps |
| `low`         | 1280×720 @5fps   | 400 kbps |
| `balanced`    | 1280×720 @5fps   | 800 kbps |
| `high`        | 1280×720 @15fps  | 1.5 Mbps |
| `hd`          | 1920×1080 @15fps | 2.5 Mbps |
| `auto`        | 1280×720 @15fps  | 1.5 Mbps |

Under pressure a share gives up frames before sharpness (`maintain-resolution`),
so text stays readable and updates a little late rather than smearing. These are
ceilings: the bandwidth estimator still lowers the real bitrate on a poor link,
but the ceiling itself is fixed when the call joins and does not move mid-call.
`low` uses a preset of our own (no LiveKit screen preset is that small); the
others are LiveKit's `ScreenSharePresets`. The values are chosen, not measured.

`auto` caps high on purpose. The point of it is to let the estimator choose, so
a low ceiling would defeat it - it publishes the full simulcast ladder and lets
congestion control pick a rung. `balanced` caps at 360p instead, which is what
you want when the bandwidth bill is yours and you would rather it be
predictable.

Every profile publishes Opus with DTX (nothing sent during silence) and
in-band FEC, and audio never simulcasts. So when the estimator runs short, it
is video that loses a rung - and past that, `audioFirst` stops video
altogether rather than let the call go quiet.

**Where the numbers come from.** The resolutions, bitrates and frame rates are
`VideoPresets` and `AudioPresets` from `livekit-client`, unchanged: they ship
with the transport, are what its congestion control is tuned against, and move
with it. We chose which preset each profile caps at and which rungs sit
beneath it; we did not invent a bitrate ladder we would then have no way to
re-derive. The ceilings above are arithmetic on those presets, not measured
throughput - what a given network actually delivers is always lower.

## Connection diagnostics

The quick answer - which path this call took:

```js
const info = await call.getConnectionInfo()
// { route: 'relay', protocol: 'udp', relayProtocol: 'udp', rttMs: 48 }
```

| Field           | Notes                                                          |
| --------------- | -------------------------------------------------------------- |
| `route`         | `'direct'`, `'stun'`, `'relay'` or `'unknown'`                 |
| `protocol`      | `'udp'`, `'tcp'` or `'unknown'` - this device to the first hop |
| `relayProtocol` | For a relay: `'udp'`, `'tcp'`, `'tls'`, or null                |
| `rttMs`         | Round trip to the media server, or null                        |

Join with `forceRelay: true` and assert `route === 'relay'` to prove the TURN
server works end to end.

### The full picture

```js
const d = await call.getDiagnostics()
// route, relayProtocol, rttMs, health,
// audioIn/audioOut:  { kbps, packetLossPercent, jitterMs }
// videoIn/videoOut:  { kbps, packetLossPercent, jitterMs, width, height, fps }
// totalInKbps, totalOutKbps, availableOutgoingKbps

call.sessionStats
// { connectMs, reconnects, reconnectingMs, lastReconnectMs,
//   mediaInterruptions, videoSuspensions, endedBecause }
```

**A field the browser does not report is `null`, never a plausible number.**
Rates are differences, so they need two samples to exist at all: the first
reading of a call has a route and an RTT and no bitrates. That is correct
rather than a bug. `availableOutgoingKbps` is Chromium-only, and an estimate
even there.

Packet loss is computed over the interval between samples, not since the call
began, so a bad patch ten minutes ago stops dragging the current reading down.

Nothing here contains an access token, a TURN credential, an API key, or a
candidate IP address. The route is a _type_, which is what a support engineer
needs, without putting a participant's home address into your logs.

### Health

```js
call.on('health', (health) => setBadge(health))
call.connectionHealth // the latest grade
```

`'excellent' | 'good' | 'fair' | 'poor' | 'critical' | 'disconnected'`

The grade follows **audio** - video loss on a congested link is the system
working as intended, not a problem to report. The worst of RTT, packet loss and
jitter decides it; averaging them would let 12% loss hide behind a good RTT,
and a call with 12% loss is unusable whatever its latency.

| Grade       | RTT     | Loss  | Jitter  |
| ----------- | ------- | ----- | ------- |
| `excellent` | ≤150 ms | ≤0.5% | ≤20 ms  |
| `good`      | ≤300 ms | ≤2%   | ≤40 ms  |
| `fair`      | ≤500 ms | ≤5%   | ≤80 ms  |
| `poor`      | ≤900 ms | ≤10%  | ≤150 ms |
| `critical`  | above   | above | above   |

These are judgement, not measurement, and they are exposed so you can disagree

- pass `healthThresholds` to move them. Their limits are worth knowing: they
  grade **instantaneous samples**, so one reading says little, and they describe
  only _this_ leg to the SFU. The other participant's link may be far worse and
  nothing here can see it.

## Pre-call network test

```js
import { testNetwork } from '@duplex-sdk/client'

const result = await testNetwork({
  url: 'wss://media.example.com',
  iceServers, // from your server, with credentials
  checkDevices: true,
})
// { signalling, paths, devices, bestPath, callable, summary }
```

Each media path is tested by ICE gathering against one candidate type at a
time, with a real `RTCPeerConnection`. A relay candidate only exists if the
browser reached the TURN server, got through the NAT and firewall in the way,
authenticated, and was granted an allocation - so this is an honest test of
**reachability**.

It is **not** a test that media flows end to end. Nothing here proves the far
side can be reached, and a path reported as available can still fail in a call.

`result.summary` is one sentence naming the thing to fix, written for a support
ticket rather than a developer.

### What it deliberately does not report

- **No packet loss figure.** Measuring loss needs a sustained media stream for
  several seconds; this test sends none, and a percentage derived from a few
  STUN exchanges would be noise presented as a measurement.
- **No bandwidth estimate.** That means saturating the link, which is the
  opposite of a lightweight pre-call check - and on the metered connections
  this exists to serve, actively rude.
- **No ICE/TCP result.** ICE/TCP candidates are advertised by the server, not
  gathered locally, so a client-side gather can prove nothing about them.

`iceServers` has to come from your backend, because TURN credentials here are
derived per session and delivered over signalling - there is no static secret
to hand the browser.

## Errors

One error type, with a code you can branch on. The underlying transport throws a
dozen classes named after its own internals; you should only have to handle the
handful of things that can actually go wrong.

```js
import { joinCall, DuplexCallError } from '@duplex-sdk/client'

try {
  await joinCall({ token, url })
} catch (error) {
  if (error instanceof DuplexCallError) {
    switch (error.code) {
      case 'token_rejected':
        return refreshTokenAndRetry()
      case 'device_denied':
        return askForPermission()
      case 'device_missing':
        return joinAsListener()
      case 'connection_failed':
        return showRetry()
      case 'unsupported':
        return showUnsupportedBrowser()
    }
  }
  throw error
}
```

| Code                | Means                                               | Do                                |
| ------------------- | --------------------------------------------------- | --------------------------------- |
| `token_rejected`    | Expired, for another room, or never valid           | Mint a new token and retry        |
| `device_denied`     | The person, browser or OS refused camera/microphone | Explain and ask again             |
| `device_missing`    | No camera or microphone to open                     | Join as a listener                |
| `connection_failed` | The network would not carry the call                | Offer a retry                     |
| `unsupported`       | This runtime has no WebRTC                          | See [React Native](#react-native) |

`DuplexCallError` also carries `cause` - the underlying transport error, for
your logs.

Failures _after_ joining arrive on the `error` event rather than as a throw:

```js
call.on('error', (error) => log.warn({ code: error.code }, error.message))
```

A refused camera is not a failed call. You are still connected and can still be
heard - `joinCall` resolves and the camera simply stays off.

## React Native

Use [`@duplex-sdk/react-native`](react-native.md) for initialization, native audio routes, video rendering, and hooks. Existing integrations that register the media globals themselves can continue using `@duplex-sdk/client`.

## Browser lifecycle monitoring

Applications may opt into monitorBrowserCall(call, options) from
@duplex-sdk/client. Set keepScreenAwake to true for visible calls where the
user wants screen wake protection. The monitor releases the lock when the
document is hidden, the call ends, or the returned cleanup function runs. Use
onVisibilityChange, onNetworkChange and onAudioPlaybackBlocked to update the
call interface. A blocked playback callback can show a button that calls
call.startAudio() through a user gesture.

The call still uses the native WebRTC transport recovery. Screen Wake Lock
is subject to browser and battery policy. A browser can suspend the page or
microphone when the OS locks. Plan to check call state when the page returns.
A page reload requires fresh join credentials from the application's backend.
Never store a join token in persistent browser storage to implement recovery.

The monitor can also notify an application when its local microphone track is
muted by the browser, resumes, or ends. Page lifecycle callbacks indicate
whether the page came from the browser's back-forward cache. Applications
can use these notifications when deciding to resume or ask the user to
rejoin. The SDK does not persist join credentials.
