import { getMediaTrackReference } from '@duplex-sdk/client/internal/native-renderer'
import type { PeerTrack } from '@duplex-sdk/client'
import type { ReactElement } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { mediaRuntime, type DuplexMediaTrack } from './native.js'

export interface DuplexVideoViewProps {
  track?: DuplexMediaTrack | null
  mirror?: boolean
  resizeMode?: 'cover' | 'contain'
  style?: StyleProp<ViewStyle>
  zOrder?: number
}

export function DuplexVideoView({
  track,
  mirror = false,
  resizeMode = 'cover',
  style,
  zOrder,
}: DuplexVideoViewProps): ReactElement {
  const reference = track?.kind === 'video' ? getMediaTrackReference(track as PeerTrack) : undefined
  return (
    <View style={style}>
      {reference !== undefined && (
        <TransportVideo
          {...{ reference, mirror, resizeMode }}
          {...(zOrder === undefined ? {} : { zOrder })}
        />
      )}
    </View>
  )
}

function TransportVideo({
  reference,
  mirror,
  resizeMode,
  zOrder,
}: {
  reference: NonNullable<ReturnType<typeof getMediaTrackReference>>
  mirror: boolean
  resizeMode: 'cover' | 'contain'
  zOrder?: number
}) {
  const { VideoTrack } = mediaRuntime()
  return (
    <VideoTrack
      trackRef={reference}
      style={styles.video}
      mirror={mirror}
      objectFit={resizeMode}
      {...(zOrder === undefined ? {} : { zOrder })}
    />
  )
}

const styles = StyleSheet.create({ video: { flex: 1 } })
