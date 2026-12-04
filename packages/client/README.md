# @duplex-sdk/client

Add voice and video calls to a browser app. The Duplex client SDK joins a room, gives you the list of people in the call, and lets you control their media. You supply the interface and choose where to display video.

## Installation

```bash
npm install @duplex-sdk/client
```

Use a browser with WebRTC support. Serve your app over HTTPS to use the camera and microphone. Browsers also allow local development on `localhost`. The package includes TypeScript declarations and manages its media dependencies through npm.

For ready-to-use React web controls, see [`@duplex-sdk/react`](https://www.npmjs.com/package/@duplex-sdk/react). For an Expo mobile app, see [`@duplex-sdk/react-native`](https://www.npmjs.com/package/@duplex-sdk/react-native).

## Get join credentials

Your backend creates a room and issues a token for each person using [`@duplex-sdk/server`](https://www.npmjs.com/package/@duplex-sdk/server) or the Duplex REST API. Have the browser call your authenticated join endpoint. That endpoint should check whether the signed-in person can join and return a JSON object with two fields.

| Field   | What to pass                                           |
| ------- | ------------------------------------------------------ |
| `token` | The short-lived token created for that person and room |
| `url`   | The media server address from the same token response  |

The path `/api/call/join` in this example belongs to your application. Keep your Duplex secret API key on your backend.

## Join and show a remote camera

This example renders the first remote camera available. Add the following HTML to your page and place the JavaScript in your browser entry file.

```html
<button id="join-call" type="button">Join call</button>
<button id="leave-call" type="button">Leave call</button>
<button id="start-audio" type="button" hidden>Play call audio</button>
<p id="call-status" role="status"></p>
<video id="remote-video" autoplay playsinline muted></video>
```

```js
import { joinCall } from '@duplex-sdk/client'

const joinButton = document.querySelector('#join-call')
const leaveButton = document.querySelector('#leave-call')
const audioButton = document.querySelector('#start-audio')
const status = document.querySelector('#call-status')
const video = document.querySelector('#remote-video')

let call
let camera
let unsubscribe = []

function showCamera(nextCamera) {
  if (camera === nextCamera) return
  camera?.detach(video)
  camera = nextCamera
  camera?.attach(video)
}

function clearCall() {
  showCamera(undefined)
  unsubscribe.forEach((stop) => stop())
  unsubscribe = []
  call = undefined
  audioButton.hidden = true
  joinButton.disabled = false
  leaveButton.disabled = true
}

clearCall()

joinButton.addEventListener('click', async () => {
  joinButton.disabled = true
  status.textContent = 'Joining…'

  try {
    const response = await fetch('/api/call/join', { method: 'POST' })
    if (!response.ok) throw new Error('Could not get permission to join the call.')

    const { token, url } = await response.json()
    const joined = await joinCall({ token, url, microphone: false, camera: false })
    call = joined

    const renderPeers = (peers) => {
      showCamera(peers.find((peer) => !peer.isLocal && peer.camera)?.camera)
    }
    const renderAudio = (canPlay) => {
      audioButton.hidden = canPlay
    }

    unsubscribe = [
      joined.on('peers', renderPeers),
      joined.on('audio', renderAudio),
      joined.on('state', (state) => {
        status.textContent = state === 'left' ? 'Left call.' : state
        if (state === 'left') clearCall()
      }),
    ]
    renderPeers(joined.peers)
    renderAudio(joined.canPlayAudio)
    status.textContent = joined.state
    leaveButton.disabled = false

    try {
      await joined.setMicrophone(true)
    } catch {
      if (call === joined) status.textContent = 'Joined with the microphone off.'
    }
  } catch (error) {
    clearCall()
    status.textContent = error instanceof Error ? error.message : 'Could not join the call.'
  }
})

audioButton.addEventListener('click', async () => {
  try {
    await call?.startAudio()
  } catch {
    status.textContent = 'Could not play call audio.'
  }
})

leaveButton.addEventListener('click', async () => {
  const leaving = call
  if (!leaving) return

  leaveButton.disabled = true
  try {
    await leaving.leave()
  } catch {
    if (call === leaving) status.textContent = 'Could not leave the call cleanly.'
  } finally {
    if (call === leaving) clearCall()
  }
})
```

The example joins with capture off, then requests the microphone so it can handle a refusal at the point where it calls `setMicrophone()`. Enable the camera from a separate button in your application. The SDK plays received audio by default, so the video element stays muted. If the browser blocks automatic playback, the example offers a button that starts audio from a user interaction.

## Render people and manage devices

Read `call.peers` for the current list. The `peers` event updates when someone joins or leaves, when their tracks change, or when speaking or participant information changes. A peer includes the `identity` from their join token, a display `name` when available, `isLocal`, `speaking`, and media tracks. Use `camera`, `microphone`, and `screenShare` to decide what to render. A track can be unavailable when a participant turns it off or when you have not subscribed to it.

Attach a camera or screen-share track to a video element with `track.attach(element)`. Detach that same track from the element when the track changes or the element is removed. If you choose `audio: 'manual'`, attach each remote microphone to your own audio element. Leave your local microphone out of playback to avoid feedback.

| Action                                                   | API                                                            |
| -------------------------------------------------------- | -------------------------------------------------------------- |
| Start or stop sharing your microphone or camera          | `setMicrophone(enabled)`, `setCamera(enabled)`                 |
| Switch between front and rear cameras where available    | `flipCamera()`                                                 |
| Find or switch a camera, microphone, or supported output | `listDevices(kind)`, `switchDevice(kind, deviceId)`            |
| Select whether to receive one participant's video        | `setParticipantVideo(identity, enabled)`                       |
| Share or stop sharing the screen on a supported browser  | `setScreenShare(enabled)`, `isScreenSharing`, `canShareScreen` |
| Send text or binary data to participants                 | `sendMessage(payload, options)` and the `message` event        |

Device kinds are `audioinput`, `videoinput`, and `audiooutput`. Device labels can be empty until permission is granted. Audio output selection depends on browser support. Call `leave()` when the user leaves your call screen. The function returned by `call.on()` removes that event listener.

## Connection quality and errors

Use the `state` event to show when a call is connecting, connected, reconnecting, or has ended. When it ends, check `leftReason` to distinguish a user leaving, the room ending, or a lost connection. To reduce video bandwidth, choose a quality profile with `setQuality()`. Use `listQualityProfiles()` to populate a settings screen. The `videoSuspended` event tells you when the SDK pauses or restores video to help preserve audio quality.

Use `getDiagnostics()` or the `diagnostics` event to inspect available network and media measurements during a call. `testNetwork({ url })` checks whether the media address responds and whether the browser can find local network addresses to try. If your deployment provides TURN relay credentials, pass them as `iceServers` to check a relayed route too. Use a live call to verify end-to-end audio and video.

For application-owned call continuity, supply `callId` and `recovery.getToken` to `joinCall`. The callback obtains a fresh token for the same room and identity after LiveKit's transport retries have finished. Return `null` when the application ends the session. The SDK keeps the same call object and media choices when rejoin succeeds. Listen for `connection` to distinguish transport retries, fresh-token recovery and terminal status. Read `mediaDiagnostics` for track state, observable microphone interruptions and nullable startup timings.

A failed join or media control can throw `DuplexCallError`. Its `code` tells you what to do. Request fresh credentials for `token_rejected`, offer permission or device guidance for `device_denied` and `device_missing`, and offer a retry for `connection_failed`. Check the browser and secure context if the SDK reports `unsupported`.

## Documentation and license

[Browser SDK guide](https://github.com/majortyga/duplex-sdk/blob/main/docs/sdk/README.md) · [Token API](https://api.duplex.ng/docs) · [MIT license](https://github.com/majortyga/duplex-sdk/blob/main/LICENSE)
