import { DuplexCallError } from '@duplex-sdk/client'

export type AudioSessionMode = 'managed' | 'external'
export interface DuplexInitializationOptions {
  audioSession?: AudioSessionMode
}

interface AudioRuntime {
  register(mode: AudioSessionMode): void
  start(): Promise<void>
  stop(): Promise<void>
}

export function createRuntime(platform: string, native: AudioRuntime) {
  let mode: AudioSessionMode | undefined
  let leases = 0
  let audioWork = Promise.resolve()

  function initialize(options: DuplexInitializationOptions = {}): AudioSessionMode {
    const requested = options.audioSession ?? mode ?? 'managed'
    if (platform !== 'android' && platform !== 'ios') {
      throw new DuplexCallError('unsupported', 'Use the native SDK on Android or iOS.')
    }
    if (requested !== 'managed' && requested !== 'external') {
      throw new TypeError('audioSession must be managed or external.')
    }
    if (mode !== undefined && mode !== requested) {
      throw new DuplexCallError(
        'unsupported',
        `Duplex audio is already initialized in ${mode} mode.`,
      )
    }
    if (mode === undefined) {
      try {
        native.register(requested)
        mode = requested
      } catch (cause) {
        throw new DuplexCallError(
          'unsupported',
          'Native media could not initialize. Configure the Duplex Expo plugin and rebuild a native development client.',
          cause,
        )
      }
    }
    return requested
  }

  function serialize(work: () => Promise<void>) {
    const next = audioWork.then(work)
    audioWork = next.catch(() => undefined)
    return next
  }

  async function acquireAudio(): Promise<() => Promise<void>> {
    if (initialize() === 'external') return async () => undefined
    await serialize(async () => {
      if (leases === 0) {
        try {
          await native.start()
        } catch (error) {
          await native.stop().catch(() => undefined)
          throw error
        }
      }
      leases += 1
    })
    let released = false
    return () => {
      if (released) return Promise.resolve()
      released = true
      return serialize(async () => {
        leases -= 1
        if (leases === 0) await native.stop()
      })
    }
  }

  return { initialize, acquireAudio }
}
