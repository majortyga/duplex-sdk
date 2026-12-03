import { randomUUID } from 'expo-crypto'
import * as Notifications from 'expo-notifications'
import * as SecureStore from 'expo-secure-store'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import {
  DuplexVideoView,
  listQualityProfiles,
  testNetwork,
  useCall,
  type DuplexParticipant,
  type DuplexAudioDevice,
  type MediaQualityProfile,
} from '@duplex-sdk/react-native'
import {
  createTelcomAdapter,
  useTelcomCall,
  type CallContact,
  type CallCredentials,
  type CallType,
} from '@duplex-sdk/telcom-adapter'
import {
  CallingApiError,
  createApi,
  enablePush,
  roomMode,
  telcomBackend,
  type HistoryItem,
  type Login,
} from './api'

const light = {
  bg: '#F4F6F0',
  panel: '#FFFFFF',
  text: '#1B302A',
  faded: '#4D635B',
  line: '#CCD8CE',
  accent: '#235A44',
  fill: '#D9EBDD',
  danger: '#AE3241',
}
const dark = {
  bg: '#101C19',
  panel: '#1A2A25',
  text: '#EBF5EA',
  faded: '#A8BDB1',
  line: '#344A41',
  accent: '#ADDCBB',
  fill: '#253F33',
  danger: '#FFABB5',
}
type Palette = typeof light
type Session = Login & { device: string }
const profiles = listQualityProfiles()
const terminal = new Set(['idle', 'ended', 'declined', 'cancelled', 'missed', 'failed', 'busy'])
const formatTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Please try again.')

function Action({
  label,
  onPress,
  colors,
  danger = false,
  disabled = false,
}: {
  label: string
  onPress: () => void
  colors: Palette
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { opacity: disabled ? 0.5 : pressed ? 0.75 : 1, backgroundColor: colors.fill },
      ]}
    >
      <Text style={{ color: danger ? colors.danger : colors.accent, fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  )
}

function Avatar({ name, colors }: { name: string; colors: Palette }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
  return (
    <View style={[styles.avatar, { backgroundColor: colors.fill }]}>
      <Text style={{ fontWeight: '800', color: colors.accent }}>{initials}</Text>
    </View>
  )
}

function Field({
  label,
  value,
  change,
  colors,
  hidden = false,
}: {
  label: string
  value: string
  change: (value: string) => void
  colors: Palette
  hidden?: boolean
}) {
  return (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      autoCapitalize="none"
      autoCorrect={false}
      secureTextEntry={hidden}
      value={value}
      onChangeText={change}
      placeholderTextColor={colors.faded}
      style={[
        styles.field,
        { color: colors.text, borderColor: colors.line, backgroundColor: colors.panel },
      ]}
    />
  )
}

export function App() {
  const scheme = useColorScheme()
  const colors = scheme === 'dark' ? dark : light
  const [ready, setReady] = useState(false)
  const [device, setDevice] = useState('')
  const [session, setSession] = useState<Session | null>(null)
  const [userId, setUserId] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    void (async () => {
      const id = (await SecureStore.getItemAsync('device')) ?? randomUUID()
      await SecureStore.setItemAsync('device', id)
      const token = await SecureStore.getItemAsync('session')
      if (current) setDevice(id)
      if (token !== null) {
        const user = await createApi(id, token).request<CallContact>('/me')
        if (current) setSession({ token, user, device: id })
      }
    })()
      .catch((failure: unknown) => {
        if (current) setError(errorText(failure))
      })
      .finally(() => {
        if (current) setReady(true)
      })
    return () => {
      current = false
    }
  }, [])

  async function signIn() {
    setBusy(true)
    setError('')
    try {
      const login = await createApi(device).request<Login>('/sessions', 'POST', {
        userId: userId.trim(),
        code,
      })
      await SecureStore.setItemAsync('session', login.token)
      setSession({ ...login, device })
      setCode('')
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }
  async function signOut() {
    if (session === null) return
    try {
      await createApi(device, session.token).request('/sessions/current', 'DELETE')
    } catch (failure) {
      if (!(failure instanceof CallingApiError) || failure.status !== 401) throw failure
    }
    await SecureStore.deleteItemAsync('session')
    setSession(null)
  }
  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}>
        <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
        {session !== null ? (
          roomMode ? (
            <Rooms {...{ colors, session, signOut }} />
          ) : (
            <Calling {...{ colors, session, signOut }} />
          )
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.content, styles.signIn]}
          >
            <Text style={[styles.brand, { color: colors.accent }]}>DUPLEX</Text>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
              Sign in to calling
            </Text>
            {ready && (
              <>
                <Field label="User ID" value={userId} change={setUserId} colors={colors} />
                <Field label="Access code" value={code} change={setCode} colors={colors} hidden />
                <Action
                  label={busy ? 'Signing in…' : 'Sign in'}
                  colors={colors}
                  disabled={busy || !device || !userId || !code}
                  onPress={() => void signIn()}
                />
              </>
            )}
            <Status colors={colors} error={error} />
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}

type SignedIn = { colors: Palette; session: Session; signOut: () => Promise<void> }

function Calling({ colors, session, signOut }: SignedIn) {
  const adapter = useMemo(
    () => createTelcomAdapter(telcomBackend(session.token, session.device, session.user)),
    [session],
  )
  const api = useMemo(() => createApi(session.device, session.token), [session])
  const calling = useTelcomCall(adapter)
  const [tab, setTab] = useState<'People' | 'History' | 'Settings'>('People')
  const [people, setPeople] = useState<CallContact[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [initialized, setInitialized] = useState(false)
  const [expiry, setExpiry] = useState(0)
  const [preferredQuality, setPreferredQuality] = useState<MediaQualityProfile>('auto')
  const engaged = !terminal.has(calling.state)
  const run = (work: () => void | Promise<unknown>) => {
    setError('')
    void Promise.resolve()
      .then(work)
      .catch((failure: unknown) => setError(errorText(failure)))
  }
  useEffect(() => {
    let live = true
    let started = false
    // A Strict Mode probe can finish before the native listeners are installed.
    void Promise.resolve()
      .then(async () => {
        if (!live) return
        started = true
        await adapter.initialize()
        if (live) setInitialized(true)
      })
      .catch((failure: unknown) => {
        if (live) setError(errorText(failure))
      })
    return () => {
      live = false
      if (started) void adapter.dispose()
    }
  }, [adapter])
  useEffect(() => {
    let live = true
    void api
      .request<CallContact[]>('/users')
      .then((users) => {
        if (live) setPeople(users)
      })
      .catch((failure: unknown) => {
        if (live) setError(errorText(failure))
      })
    return () => {
      live = false
    }
  }, [api])
  useEffect(() => {
    if (tab !== 'History' || engaged) return
    let live = true
    void api
      .request<HistoryItem[]>('/calls/history')
      .then((calls) => {
        if (live) setHistory(calls)
      })
      .catch((failure: unknown) => {
        if (live) setError(errorText(failure))
      })
    return () => {
      live = false
    }
  }, [api, tab, engaged])
  useEffect(() => {
    if (!initialized || enablePush || engaged) return
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void adapter.reconcile().catch(() => undefined)
    }, 5_000)
    return () => clearInterval(timer)
  }, [adapter, initialized, engaged])
  useEffect(() => {
    const expiresAt = calling.invitation?.expiresAt
    if (expiresAt === undefined || calling.state !== 'incoming') return
    const tick = () =>
      setExpiry(Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1_000)))
    tick()
    const timer = setInterval(tick, 1_000)
    return () => clearInterval(timer)
  }, [calling.invitation?.expiresAt, calling.state])
  useEffect(() => {
    if (calling.media !== null)
      void calling.media
        .setQuality(preferredQuality)
        .catch((failure: unknown) => setError(errorText(failure)))
  }, [calling.media, preferredQuality])

  const other = calling.direction === 'incoming' ? calling.caller : calling.recipient
  const start = (person: CallContact, type: CallType) =>
    run(() => adapter.startCall({ recipientId: person.id, requestId: randomUUID(), type }))
  const content = engaged ? (
    <>
      {other !== null && <Avatar name={other.displayName} colors={colors} />}
      <Heading colors={colors}>{other?.displayName ?? 'Your call'}</Heading>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.faded }}>
        {stateLabel(calling.state)}
        {calling.connectedAt === null ? '' : ` · ${formatTime(calling.duration)}`}
      </Text>
      {calling.state === 'incoming' && (
        <>
          <Text style={{ color: colors.faded }}>
            {calling.invitation?.type === 'video' ? 'Video call' : 'Voice call'} · {expiry}s
          </Text>
          <View style={styles.actions}>
            {calling.invitation?.type === 'video' && (
              <Action
                label="Answer with video"
                colors={colors}
                onPress={() => run(() => calling.answer({ camera: true }))}
              />
            )}
            <Action label="Answer audio" colors={colors} onPress={() => run(calling.answer)} />
            <Action label="Decline" colors={colors} danger onPress={() => run(calling.decline)} />
          </View>
        </>
      )}
      {calling.media !== null && (
        <>
          <VideoStage participants={calling.participants} colors={colors} />
          <Text style={{ color: colors.faded }}>
            {calling.connectionQuality ?? 'Measuring connection'}
            {calling.isVideoSuspended ? ' · Video paused to protect audio' : ''}
          </Text>
          {calling.currentAudioDevice !== null && (
            <Text style={{ color: colors.faded }}>Audio · {calling.currentAudioDevice.label}</Text>
          )}
          <View style={styles.actions}>
            <Action
              label={calling.isMuted ? 'Unmute' : 'Mute'}
              colors={colors}
              onPress={() => run(calling.toggleMute)}
            />
            <Action
              label={calling.speakerEnabled ? 'Default audio' : 'Speaker'}
              colors={colors}
              onPress={() => run(calling.toggleSpeaker)}
            />
            {Platform.OS === 'ios' && (
              <Action
                label="Audio routes"
                colors={colors}
                onPress={() => run(calling.showAudioRoutePicker)}
              />
            )}
            <Action
              label={calling.isCameraOn ? 'Turn camera off' : 'Turn camera on'}
              colors={colors}
              onPress={() => run(calling.toggleCamera)}
            />
            <Action
              label="Switch camera"
              colors={colors}
              disabled={!calling.isCameraOn}
              onPress={() => run(calling.switchCamera)}
            />
          </View>
          <Quality colors={colors} current={preferredQuality} select={setPreferredQuality} />
        </>
      )}
      {calling.state !== 'incoming' && (
        <Action
          label={calling.connectedAt === null ? 'Cancel' : 'End call'}
          colors={colors}
          danger
          onPress={() => run(calling.hangUp)}
        />
      )}
    </>
  ) : (
    <>
      <Heading colors={colors}>{tab}</Heading>
      <View style={styles.actions}>
        {(['People', 'History', 'Settings'] as const).map((name) => (
          <Action key={name} label={name} colors={colors} onPress={() => setTab(name)} />
        ))}
      </View>
      {calling.state !== 'idle' && (
        <Text style={{ color: colors.faded }}>{stateLabel(calling.state)}</Text>
      )}
      {tab === 'People' && (
        <>
          <Field label="Find a person" value={query} change={setQuery} colors={colors} />
          {people
            .filter((person) =>
              person.displayName.toLowerCase().includes(query.trim().toLowerCase()),
            )
            .map((person) => (
              <View key={person.id} style={[styles.row, { backgroundColor: colors.panel }]}>
                <Avatar name={person.displayName} colors={colors} />
                <Text style={[styles.person, { color: colors.text }]}>{person.displayName}</Text>
                <Action
                  label="Audio"
                  colors={colors}
                  disabled={!initialized}
                  onPress={() => start(person, 'audio')}
                />
                <Action
                  label="Video"
                  colors={colors}
                  disabled={!initialized}
                  onPress={() => start(person, 'video')}
                />
              </View>
            ))}
        </>
      )}
      {tab === 'History' &&
        (history.length === 0 ? (
          <Text style={{ color: colors.faded }}>No calls yet.</Text>
        ) : (
          history.map((item) => {
            const incoming = item.recipient.id === session.user.id
            const person = incoming ? item.caller : item.recipient
            return (
              <View key={item.id} style={[styles.row, { backgroundColor: colors.panel }]}>
                <Avatar name={person.displayName} colors={colors} />
                <View style={styles.person}>
                  <Text style={{ color: colors.text }}>{person.displayName}</Text>
                  <Text style={{ color: colors.faded }}>
                    {incoming ? 'Incoming' : 'Outgoing'} {item.type} · {item.state} ·{' '}
                    {formatTime(item.durationSeconds)}
                  </Text>
                  <Text style={{ color: colors.faded }}>
                    {new Date(item.startedAt).toLocaleString()}
                  </Text>
                </View>
                <Action
                  label="Call back"
                  colors={colors}
                  disabled={!initialized}
                  onPress={() => start(person, item.type)}
                />
              </View>
            )
          })
        ))}
      {tab === 'Settings' && (
        <>
          <Quality colors={colors} current={preferredQuality} select={setPreferredQuality} />
          <Action
            label="Microphone and camera settings"
            colors={colors}
            onPress={() => run(Linking.openSettings)}
          />
          {enablePush && (
            <Action
              label="Request notifications"
              colors={colors}
              onPress={() =>
                run(async () => {
                  if (!(await Notifications.requestPermissionsAsync()).granted)
                    await Linking.openSettings()
                })
              }
            />
          )}
          <Text style={{ color: colors.faded }}>
            {enablePush
              ? 'Native push enabled for this build'
              : 'Incoming calls refresh while the app is open'}
          </Text>
          <Action
            label="Sign out"
            colors={colors}
            onPress={() =>
              run(async () => {
                try {
                  await adapter.unregisterDevice()
                } finally {
                  await signOut()
                }
              })
            }
          />
        </>
      )}
    </>
  )
  return (
    <Screen colors={colors}>
      {content}
      <Status colors={colors} error={error || calling.error || ''} />
    </Screen>
  )
}

function Rooms({ colors, session, signOut }: SignedIn) {
  const api = useMemo(() => createApi(session.device, session.token), [session])
  const [credentials, setCredentials] = useState<CallCredentials | null>(null)
  const [quality, setQuality] = useState<MediaQualityProfile>('auto')
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [audioDevices, setAudioDevices] = useState<DuplexAudioDevice[]>([])
  const [hiddenVideo, setHiddenVideo] = useState<ReadonlySet<string>>(new Set())
  const call = useCall({
    token: credentials?.token ?? '',
    url: credentials?.url ?? '',
    enabled: credentials !== null,
  })
  const run = (work: () => Promise<unknown>) => {
    setError('')
    void work().catch((failure: unknown) => setError(errorText(failure)))
  }
  useEffect(() => {
    if (call.call !== null)
      void call.call.setQuality(quality).catch((failure: unknown) => setError(errorText(failure)))
  }, [call.call, quality])
  const getCredentials = () => api.request<CallCredentials>('/groups/token', 'POST')
  return (
    <Screen colors={colors}>
      <Heading colors={colors}>Group room</Heading>
      <Text style={{ color: colors.faded }}>
        {stateLabel(call.state)}
        {call.call === null
          ? ''
          : ` · ${formatTime(call.duration)} · ${call.connectionQuality ?? 'Measuring'}${call.isVideoSuspended ? ' · Video paused' : ''}`}
      </Text>
      <Quality colors={colors} current={quality} select={setQuality} />
      {credentials === null && (
        <View style={styles.actions}>
          <Action
            label="Join room"
            colors={colors}
            disabled={busy}
            onPress={() =>
              run(async () => {
                setBusy(true)
                try {
                  setCredentials(await getCredentials())
                } finally {
                  setBusy(false)
                }
              })
            }
          />
          <Action
            label="Test network"
            colors={colors}
            disabled={busy}
            onPress={() =>
              run(async () => {
                setBusy(true)
                try {
                  setResult((await testNetwork({ url: (await getCredentials()).url })).summary)
                } finally {
                  setBusy(false)
                }
              })
            }
          />
          <Action label="Sign out" colors={colors} onPress={() => run(signOut)} />
        </View>
      )}
      {result !== '' && <Text style={{ color: colors.faded }}>{result}</Text>}
      {credentials !== null && (
        <>
          <MediaGrid
            participants={call.participants}
            colors={colors}
            hiddenVideo={hiddenVideo}
            toggleVideo={(identity) => {
              const enabled = hiddenVideo.has(identity)
              call.call?.setParticipantVideo(identity, enabled)
              const next = new Set(hiddenVideo)
              if (enabled) next.delete(identity)
              else next.add(identity)
              setHiddenVideo(next)
            }}
          />
          <View style={styles.actions}>
            <Action
              label={call.isMicrophoneOn ? 'Mute' : 'Unmute'}
              colors={colors}
              onPress={() => run(() => call.setMicrophone(!call.isMicrophoneOn))}
            />
            <Action
              label={call.isCameraOn ? 'Camera off' : 'Camera on'}
              colors={colors}
              onPress={() => run(() => call.setCamera(!call.isCameraOn))}
            />
            <Action
              label="Switch camera"
              colors={colors}
              disabled={!call.isCameraOn}
              onPress={() => run(call.switchCamera)}
            />
            <Action
              label="Leave room"
              colors={colors}
              danger
              onPress={() => {
                setCredentials(null)
                setHiddenVideo(new Set())
                setAudioDevices([])
              }}
            />
            <Action
              label="Audio routes"
              colors={colors}
              disabled={call.call === null}
              onPress={() =>
                run(async () => {
                  if (Platform.OS === 'ios') await call.call?.showAudioRoutePicker()
                  else setAudioDevices((await call.call?.getAvailableAudioDevices()) ?? [])
                })
              }
            />
          </View>
          {audioDevices.length > 0 && (
            <View style={styles.actions}>
              {audioDevices.map((device) => (
                <Action
                  key={device.id}
                  label={device.label}
                  colors={colors}
                  onPress={() => run(async () => call.call?.setAudioDevice(device.id))}
                />
              ))}
            </View>
          )}
          {call.diagnostics !== null && (
            <Text style={{ color: colors.faded }}>Network path · {call.diagnostics.route}</Text>
          )}
        </>
      )}
      <Status colors={colors} error={error || call.error?.message || ''} />
    </Screen>
  )
}

function stateLabel(state: string) {
  if (state === 'reconnecting') return 'Reconnecting…'
  if (state === 'incoming') return 'Incoming call'
  if (state === 'outgoing') return 'Starting call…'
  if (state === 'idle') return 'Ready to call'
  return `${state.charAt(0).toUpperCase()}${state.slice(1)}`
}

function MediaGrid({
  participants,
  colors,
  hiddenVideo,
  toggleVideo,
}: {
  participants: DuplexParticipant[]
  colors: Palette
  hiddenVideo: ReadonlySet<string>
  toggleVideo(identity: string): void
}) {
  const { width } = useWindowDimensions()
  const sorted = [...participants].sort((a, b) => Number(a.isLocal) - Number(b.isLocal))
  return (
    <View style={styles.grid}>
      {sorted.map((person) => (
        <View
          key={person.identity}
          style={[
            styles.tile,
            {
              backgroundColor: colors.panel,
              borderColor: person.speaking ? colors.accent : colors.line,
              minWidth: width > 500 ? 200 : 145,
            },
          ]}
        >
          {person.camera === null ? (
            <Avatar name={person.name ?? person.identity} colors={colors} />
          ) : (
            <DuplexVideoView track={person.camera} mirror={person.isLocal} style={styles.video} />
          )}
          <Text numberOfLines={1} style={{ color: colors.text }}>
            {person.name ?? person.identity}
            {person.isLocal ? ' · You' : ''}
          </Text>
          {person.microphone === null && <Text style={{ color: colors.faded }}>Muted</Text>}
          {!person.isLocal && (
            <Action
              colors={colors}
              label={hiddenVideo.has(person.identity) ? 'Show video' : 'Hide video'}
              onPress={() => toggleVideo(person.identity)}
            />
          )}
        </View>
      ))}
    </View>
  )
}

function VideoStage({
  participants,
  colors,
}: {
  participants: DuplexParticipant[]
  colors: Palette
}) {
  const local = participants.find((participant) => participant.isLocal)
  const remote = participants.find((participant) => !participant.isLocal)
  if (!local?.camera && !remote?.camera) return null
  return (
    <View style={[styles.stage, { backgroundColor: colors.panel }]}>
      {remote?.camera ? (
        <DuplexVideoView track={remote.camera} style={StyleSheet.absoluteFill} />
      ) : (
        <Avatar name={remote?.name ?? remote?.identity ?? 'Guest'} colors={colors} />
      )}
      {local?.camera && (
        <DuplexVideoView track={local.camera} style={styles.preview} mirror zOrder={1} />
      )}
    </View>
  )
}

function Quality({
  colors,
  current,
  select,
}: {
  colors: Palette
  current: MediaQualityProfile
  select: (value: MediaQualityProfile) => void
}) {
  return (
    <View style={styles.actions}>
      {profiles.map((profile) => (
        <Action
          key={profile.profile}
          label={`${profile.label}${current === profile.profile ? ' ✓' : ''}`}
          colors={colors}
          onPress={() => select(profile.profile)}
        />
      ))}
    </View>
  )
}

function Heading({ colors, children }: { colors: Palette; children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
      {children}
    </Text>
  )
}
function Status({ colors, error }: { colors: Palette; error: string }) {
  return error === '' ? null : (
    <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
      {error}
    </Text>
  )
}
function Screen({ colors, children }: { colors: Palette; children: ReactNode }) {
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text style={[styles.brand, { color: colors.accent }]}>DUPLEX</Text>
      {children}
    </ScrollView>
  )
}
const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: 20, gap: 16 },
  signIn: { flexGrow: 1, maxWidth: 460, justifyContent: 'center' },
  brand: { fontSize: 14, fontWeight: '800', letterSpacing: 3 },
  title: { fontSize: 36, fontWeight: '800', letterSpacing: -1.25 },
  field: { borderWidth: 1, borderRadius: 12, minHeight: 50, paddingHorizontal: 14, fontSize: 16 },
  button: {
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    borderRadius: 16,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  person: { flex: 1, minWidth: 70, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 16,
    overflow: 'hidden',
    minHeight: 120,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  video: { width: '100%', height: 180, borderRadius: 12, overflow: 'hidden' },
  stage: {
    height: 400,
    borderRadius: 20,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  preview: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 100,
    height: 144,
    borderRadius: 12,
    overflow: 'hidden',
  },
})
