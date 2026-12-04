'use client'

import type { Peer, PeerTrack } from '@duplex-sdk/client'
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { useCall, type UseCallOptions, type UseCallResult } from './useCall.js'

/**
 * Drop-in components for the common case.
 *
 * Every one of them is thin, unopinionated about layout, and accepts
 * `className` - they exist so a working call takes ten lines, not so they
 * become the only way to build one. When they stop fitting, `useCall` is the
 * same hook they are written against.
 *
 * Import `@duplex-sdk/react/styles.css` for the default look, or leave it out and
 * style the class names yourself.
 */

const CallContext = createContext<UseCallResult | null>(null)

export function useCallContext(): UseCallResult {
  const value = useContext(CallContext)
  if (value === null) {
    throw new Error('This component must be rendered inside <CallProvider>.')
  }
  return value
}

export interface CallProviderProps extends UseCallOptions {
  children: ReactNode
}

export function CallProvider({ children, ...options }: CallProviderProps) {
  const call = useCall(options)
  return <CallContext.Provider value={call}>{children}</CallContext.Provider>
}

/**
 * Binds a track to a media element for as long as it is the same track.
 *
 * `@duplex-sdk/client` keeps one wrapper per underlying track, so this effect does
 * not re-run on every roster update - which is what stops the video stuttering
 * whenever somebody speaks.
 */
function useAttached<T extends HTMLMediaElement>(track: PeerTrack | null, enabled = true) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const element = ref.current
    if (track === null || element === null || !enabled) {
      return
    }
    track.attach(element)
    return () => track.detach(element)
  }, [track, enabled])
  return ref
}

export interface VideoTileProps {
  peer: Peer
  className?: string
  /** Rendered when the camera is off. Defaults to the person's initials. */
  placeholder?: ReactNode
  showName?: boolean
}

export function VideoTile({ peer, className, placeholder, showName = true }: VideoTileProps) {
  const videoRef = useAttached<HTMLVideoElement>(peer.camera)

  const label = peer.name ?? peer.identity
  const initials = label
    .split(/[\s._-]+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('')

  return (
    <div
      className={['dpx-tile', peer.speaking ? 'dpx-tile--speaking' : '', className]
        .filter(Boolean)
        .join(' ')}
      data-quality={peer.connectionQuality}
    >
      {peer.camera === null ? (
        <div className="dpx-tile__placeholder">{placeholder ?? <span>{initials}</span>}</div>
      ) : (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          // Your own tile is a mirror, and must never play your own audio back.
          muted={peer.isLocal}
          className={peer.isLocal ? 'dpx-tile__video dpx-tile__video--mirror' : 'dpx-tile__video'}
        />
      )}

      {showName && (
        <span className="dpx-tile__name">
          {label}
          {peer.isLocal && <span className="dpx-tile__you">you</span>}
        </span>
      )}
    </div>
  )
}

export interface ScreenShareTileProps {
  peer: Peer
  className?: string
}

/**
 * Someone's shared screen. Fitted with `contain`, never cropped, because a
 * cropped slide or terminal is a useless one.
 */
export function ScreenShareTile({ peer, className }: ScreenShareTileProps) {
  const videoRef = useAttached<HTMLVideoElement>(peer.screenShare ?? null)
  if (peer.screenShare == null) {
    return null
  }
  const label = peer.name ?? peer.identity
  return (
    <div
      className={['dpx-tile', 'dpx-tile--screen', className].filter(Boolean).join(' ')}
      data-quality={peer.connectionQuality}
    >
      {/* Never plays sound: shared-tab audio, if any, arrives as its own audio track. */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="dpx-tile__video dpx-tile__video--screen"
      />
      <span className="dpx-tile__name">{peer.isLocal ? 'Your screen' : `${label}'s screen`}</span>
    </div>
  )
}

/**
 * Plays one remote participant's audio - only with `audio: 'manual'`.
 *
 * The default (`audio: 'auto'`) has the SDK play everyone for you, so this
 * renders nothing then; rendering it as well would play each voice twice.
 */
export function PeerAudio({ peer }: { peer: Peer }) {
  const context = useContext(CallContext)
  const manual = context?.audioMode === 'manual'
  const audioRef = useAttached<HTMLAudioElement>(peer.microphone, manual && !peer.isLocal)
  if (peer.isLocal || !manual) {
    return null
  }
  return <audio ref={audioRef} autoPlay />
}

/**
 * Renders audio for everyone when `audio: 'manual'`. With the default
 * automatic audio it renders nothing and is safe to leave in place.
 */
export function CallAudio() {
  const { others, audioMode } = useCallContext()
  if (audioMode !== 'manual') {
    return null
  }
  return (
    <>
      {others.map((peer) => (
        <PeerAudio key={peer.identity} peer={peer} />
      ))}
    </>
  )
}

export interface CallGridProps {
  className?: string
  /** Override the tile. Gets each peer in turn. */
  renderPeer?(peer: Peer): ReactNode
}

export function CallGrid({ className, renderPeer }: CallGridProps) {
  const { peers, screenSharers } = useCallContext()
  const presenting = screenSharers.length > 0
  return (
    <div
      className={['dpx-grid', className].filter(Boolean).join(' ')}
      // Drives the column count in CSS without a resize observer.
      data-count={Math.min(peers.length, 9)}
      // With a screen on show the grid becomes a stage: the screen large, people beside it.
      data-presenting={presenting ? 'true' : undefined}
    >
      {screenSharers.map((peer) => (
        <ScreenShareTile key={`${peer.identity}:screen`} peer={peer} />
      ))}
      {peers.map((peer) =>
        renderPeer ? (
          <div key={peer.identity}>{renderPeer(peer)}</div>
        ) : (
          <VideoTile key={peer.identity} peer={peer} />
        ),
      )}
    </div>
  )
}

export interface ControlProps {
  className?: string
  children?: ReactNode
}

export function MicrophoneButton({ className, children }: ControlProps) {
  const { isMicrophoneOn, setMicrophone } = useCallContext()
  return (
    <button
      type="button"
      aria-pressed={isMicrophoneOn}
      className={['dpx-btn', isMicrophoneOn ? '' : 'dpx-btn--off', className]
        .filter(Boolean)
        .join(' ')}
      onClick={() => void setMicrophone(!isMicrophoneOn)}
    >
      {children ?? (isMicrophoneOn ? 'Mute' : 'Unmute')}
    </button>
  )
}

export function CameraButton({ className, children }: ControlProps) {
  const { isCameraOn, setCamera } = useCallContext()
  return (
    <button
      type="button"
      aria-pressed={isCameraOn}
      className={['dpx-btn', isCameraOn ? '' : 'dpx-btn--off', className].filter(Boolean).join(' ')}
      onClick={() => void setCamera(!isCameraOn)}
    >
      {children ?? (isCameraOn ? 'Stop video' : 'Start video')}
    </button>
  )
}

/**
 * Share or stop sharing the screen. Renders nothing where the runtime cannot
 * capture a screen, so it is safe to leave in every layout.
 */
export function ScreenShareButton({ className, children }: ControlProps) {
  const { isScreenSharing, canShareScreen, setScreenShare } = useCallContext()
  if (!canShareScreen) {
    return null
  }
  return (
    <button
      type="button"
      aria-pressed={isScreenSharing}
      className={['dpx-btn', isScreenSharing ? 'dpx-btn--on' : '', className]
        .filter(Boolean)
        .join(' ')}
      onClick={() => void setScreenShare(!isScreenSharing)}
    >
      {children ?? (isScreenSharing ? 'Stop sharing' : 'Share screen')}
    </button>
  )
}

export function LeaveButton({ className, children, onLeave }: ControlProps & { onLeave?(): void }) {
  const { leave } = useCallContext()
  return (
    <button
      type="button"
      className={['dpx-btn', 'dpx-btn--leave', className].filter(Boolean).join(' ')}
      onClick={() => void leave().then(() => onLeave?.())}
    >
      {children ?? 'Leave'}
    </button>
  )
}

/**
 * Appears only while the browser is blocking autoplay, and unblocks it on
 * click. Without it, a call joined without a prior click can be silent.
 */
export function StartAudioButton({ className, children }: ControlProps) {
  const { canPlayAudio, startAudio } = useCallContext()
  if (canPlayAudio) {
    return null
  }
  return (
    <button
      type="button"
      className={['dpx-btn', 'dpx-btn--audio', className].filter(Boolean).join(' ')}
      onClick={() => void startAudio()}
    >
      {children ?? 'Tap to hear the call'}
    </button>
  )
}

/** Front/back camera. Most useful on phones and tablets. */
export function FlipCameraButton({ className, children }: ControlProps) {
  const { isCameraOn, flipCamera } = useCallContext()
  return (
    <button
      type="button"
      disabled={!isCameraOn}
      className={['dpx-btn', className].filter(Boolean).join(' ')}
      onClick={() => void flipCamera()}
    >
      {children ?? 'Flip camera'}
    </button>
  )
}

/** Microphone, camera and leave in a row. Compose them yourself if you'd rather. */
export function CallControls({ className, onLeave }: { className?: string; onLeave?(): void }) {
  return (
    <div className={['dpx-controls', className].filter(Boolean).join(' ')}>
      <StartAudioButton />
      <MicrophoneButton />
      <CameraButton />
      <ScreenShareButton />
      <LeaveButton {...(onLeave && { onLeave })} />
    </div>
  )
}
