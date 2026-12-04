/**
 * A pre-call network test.
 *
 * The point is to turn "the call failed" into something a support person can
 * act on: whether signalling is reachable at all, which media paths this
 * network allows, and roughly how good the best one is. Run it before the
 * first call, or from a settings screen when someone reports trouble.
 *
 * ### What it measures, and what it cannot
 *
 * Each media path is tested by ICE gathering against one candidate type, with
 * a real `RTCPeerConnection`. That is an honest test of *reachability*: a
 * relay candidate only exists if the browser reached the TURN server, got
 * through whatever NAT and firewall sit in the way, authenticated, and was
 * given an allocation. It is **not** a test that media flows end to end -
 * nothing here proves the far side can be reached, and a path reported as
 * available can still fail in a call.
 *
 * Latency is the ICE round trip to the media server, which is the same path
 * media takes, so it is a fair number. There is deliberately **no packet loss
 * figure**: measuring loss needs a sustained media stream for several seconds,
 * this test sends none, and a loss percentage derived from a handful of STUN
 * exchanges would be noise presented as a measurement.
 *
 * Bandwidth is likewise absent. Estimating it means saturating the link, which
 * is the opposite of a lightweight pre-call check - and on the metered
 * connections this exists to serve, actively rude.
 */

export type PreCallPath = 'udp' | 'tcp' | 'turn-udp' | 'turn-tcp' | 'turn-tls'

export interface PreCallPathResult {
  path: PreCallPath
  /** A usable candidate of this kind was gathered. */
  available: boolean
  /** How long until the first candidate of this kind, in milliseconds. */
  firstCandidateMs: number | null
  /** Why not, when `available` is false. */
  detail: string | null
}

export interface PreCallIceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

export interface PreCallResult {
  signalling: {
    reachable: boolean
    /** Time to open the WebSocket, in milliseconds. */
    handshakeMs: number | null
    detail: string | null
  }
  paths: PreCallPathResult[]
  /** Null when `checkDevices` was not asked for. */
  devices: { microphone: boolean; camera: boolean; detail: string | null } | null
  /** The best path found, in preference order, or null when there is none. */
  bestPath: PreCallPath | null
  /** True when at least one media path and signalling are both available. */
  callable: boolean
  /** One sentence for a human, naming the thing to fix when there is one. */
  summary: string
}

export interface PreCallOptions {
  /** The signalling URL from `POST /v1/tokens` - `wss://media.…`. */
  url: string
  /**
   * The ICE servers to test, with credentials, as your server obtained them.
   * Without these only the direct paths can be tested, because a TURN server
   * cannot be probed without credentials for it.
   */
  iceServers?: PreCallIceServer[]
  /** Ask for the microphone and camera. Prompts the person, so it is opt-in. */
  checkDevices?: boolean
  /** Default 5000ms per path. The whole test runs the paths concurrently. */
  timeoutMs?: number
}

const PREFERENCE: PreCallPath[] = ['udp', 'tcp', 'turn-udp', 'turn-tls', 'turn-tcp']

/**
 * Whether the signalling host answers at all.
 *
 * Deliberately an HTTP request rather than a WebSocket. A signalling socket
 * needs a join token, so a tokenless attempt is refused at the upgrade - and
 * a browser reports a refused upgrade through `onerror` with no detail
 * whatsoever, indistinguishable from a host that does not exist. That made an
 * earlier version of this function report every healthy deployment as
 * unreachable.
 *
 * `mode: 'no-cors'` is what makes the HTTP request usable without the server
 * sending CORS headers for it: the response is opaque and unreadable, but the
 * promise still *resolves* when the server answered and rejects when nothing
 * did. Reachability is exactly that distinction.
 *
 * What it therefore proves: DNS resolved, TCP connected, TLS completed if
 * applicable, and something is serving on that origin. It does **not** prove
 * the thing serving is a Duplex media server, because an opaque response
 * cannot be inspected.
 */
async function checkSignalling(
  url: string,
  timeoutMs: number,
): Promise<PreCallResult['signalling']> {
  if (typeof fetch !== 'function') {
    return { reachable: false, handshakeMs: null, detail: 'this runtime has no fetch' }
  }
  // Signalling is ws:// or wss://; the same origin serves HTTP.
  const origin = url.replace(/\/+$/, '').replace(/^ws/, 'http')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const startedAt = Date.now()
  try {
    await fetch(origin, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      redirect: 'follow',
      signal: controller.signal,
    })
    return { reachable: true, handshakeMs: Date.now() - startedAt, detail: null }
  } catch (error) {
    const aborted = controller.signal.aborted
    return {
      reachable: false,
      handshakeMs: null,
      detail: aborted
        ? `no answer within ${timeoutMs}ms - the host may be unreachable or blocked`
        : `could not reach ${origin}: ${error instanceof Error ? error.message : String(error)}`,
    }
  } finally {
    clearTimeout(timer)
  }
}

function urlsOf(server: PreCallIceServer): string[] {
  return typeof server.urls === 'string' ? [server.urls] : server.urls
}

/** Which of our paths a given ICE URL exercises. */
function pathOf(url: string): PreCallPath | null {
  const lower = url.toLowerCase()
  if (lower.startsWith('turns:')) return 'turn-tls'
  if (lower.startsWith('turn:')) return lower.includes('transport=tcp') ? 'turn-tcp' : 'turn-udp'
  return null
}

/**
 * Gathers candidates against one configuration and reports what appeared.
 *
 * `iceTransportPolicy: 'relay'` is what makes a TURN test a TURN test: with
 * `all`, a host candidate appears immediately and tells us nothing about the
 * relay. For the direct paths there is no policy to set - a host candidate is
 * local by definition, and a server-reflexive one needs no credentials.
 */
async function gather(
  configuration: RTCConfiguration,
  accept: (candidate: RTCIceCandidate) => boolean,
  timeoutMs: number,
): Promise<{ ms: number | null; detail: string | null }> {
  if (typeof RTCPeerConnection === 'undefined') {
    return { ms: null, detail: 'this runtime has no WebRTC' }
  }
  const startedAt = Date.now()
  let connection: RTCPeerConnection | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const peer = new RTCPeerConnection(configuration)
    connection = peer
    // A data channel is the cheapest way to make a peer connection gather at
    // all; without a channel or a track there is nothing to negotiate.
    peer.createDataChannel('duplex-precall')
    const found = new Promise<{ ms: number | null; detail: string | null }>((resolve) => {
      timer = setTimeout(
        () => resolve({ ms: null, detail: `no candidate of this kind within ${timeoutMs}ms` }),
        timeoutMs,
      )
      peer.onicecandidate = (event) => {
        if (event.candidate === null) {
          // Gathering finished without one. Definitive, so do not wait out
          // the timeout.
          clearTimeout(timer)
          resolve({ ms: null, detail: 'gathering completed with no candidate of this kind' })
          return
        }
        if (accept(event.candidate)) {
          clearTimeout(timer)
          resolve({ ms: Date.now() - startedAt, detail: null })
        }
      }
    })
    const offer = peer.createOffer().then((description) => peer.setLocalDescription(description))
    return await Promise.race([found, offer.then(() => found)])
  } catch (error) {
    return { ms: null, detail: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
    if (connection !== undefined) {
      connection.onicecandidate = null
      connection.close()
    }
  }
}

// Native WebRTC may provide only the SDP candidate line rather than exposing
// the parsed type and protocol properties available in browsers.
function candidateField(
  candidate: RTCIceCandidate,
  field: 'type' | 'protocol',
): string | undefined {
  const provided = candidate[field]
  if (provided != null) return provided.toLowerCase()
  const parts = candidate.candidate.trim().split(/\s+/)
  return parts[field === 'protocol' ? 2 : 7]?.toLowerCase()
}

async function checkDevices(): Promise<NonNullable<PreCallResult['devices']>> {
  if (typeof navigator === 'undefined' || navigator.mediaDevices === undefined) {
    return { microphone: false, camera: false, detail: 'no media devices API in this runtime' }
  }
  const ask = async (constraints: MediaStreamConstraints): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      for (const track of stream.getTracks()) track.stop()
      return true
    } catch {
      return false
    }
  }
  // Separately, because a machine with a microphone and no camera should
  // report exactly that rather than failing both.
  const microphone = await ask({ audio: true })
  const camera = await ask({ video: true })
  return {
    microphone,
    camera,
    detail:
      microphone && camera
        ? null
        : 'permission was refused, or the device is missing or in use elsewhere',
  }
}

function summarise(result: Omit<PreCallResult, 'summary' | 'callable' | 'bestPath'>): string {
  if (!result.signalling.reachable) {
    return `Signalling is unreachable: ${result.signalling.detail ?? 'no detail'}. Nothing else can work until that does.`
  }
  const available = result.paths.filter((path) => path.available).map((path) => path.path)
  if (available.length === 0) {
    const tested = result.paths.length
    return tested === 0
      ? 'Signalling works, but no media path was tested - pass iceServers to test the relay paths.'
      : 'Signalling works, but no media path is available. This network blocks WebRTC entirely; TURN over TLS on 443 is the usual remedy and it did not come up either.'
  }
  if (available.includes('udp')) {
    return 'Direct UDP works - the best case. Calls will connect quickly and use no relay bandwidth.'
  }
  if (available.includes('turn-udp') || available.includes('turn-tls')) {
    return `Direct connectivity is blocked, but the relay is reachable over ${available
      .filter((path) => path.startsWith('turn'))
      .join(' and ')}. Calls will work, with a little more latency.`
  }
  return `Only ${available.join(' and ')} is available. Calls should connect, but expect higher latency.`
}

/**
 * Runs the test. Bounded by `timeoutMs` per path, and the paths run
 * concurrently, so the whole thing takes about one timeout rather than five.
 */
export async function testNetwork(options: PreCallOptions): Promise<PreCallResult> {
  const timeoutMs = options.timeoutMs ?? 5_000
  const iceServers = options.iceServers ?? []

  const signalling = await checkSignalling(options.url, timeoutMs)

  const jobs: Promise<PreCallPathResult>[] = [
    // Direct UDP: a host or server-reflexive UDP candidate. Needs no servers.
    gather(
      { iceServers: [] },
      (candidate) => candidateField(candidate, 'protocol') === 'udp',
      timeoutMs,
    ).then((outcome) => ({
      path: 'udp' as const,
      available: outcome.ms !== null,
      firstCandidateMs: outcome.ms,
      detail: outcome.detail,
    })),
  ]

  // ICE/TCP is advertised by the *server*, not gathered locally, so there is
  // nothing a client-side gather can prove about it. Omitted rather than
  // guessed: a path reported as available on no evidence is worse than a gap.

  const relayPaths = new Map<PreCallPath, PreCallIceServer[]>()
  for (const server of iceServers) {
    for (const url of urlsOf(server)) {
      const path = pathOf(url)
      if (path === null) continue
      const existing = relayPaths.get(path) ?? []
      existing.push({
        urls: url,
        ...(server.username === undefined ? {} : { username: server.username }),
        ...(server.credential === undefined ? {} : { credential: server.credential }),
      })
      relayPaths.set(path, existing)
    }
  }

  for (const [path, servers] of relayPaths) {
    jobs.push(
      gather(
        // One server at a time, relay only: otherwise a relay candidate from
        // the UDP endpoint would be counted as proof the TLS endpoint works.
        {
          iceServers: servers.map((server) => ({
            urls: server.urls,
            ...(server.username === undefined ? {} : { username: server.username }),
            ...(server.credential === undefined ? {} : { credential: server.credential }),
          })),
          iceTransportPolicy: 'relay',
        },
        (candidate) => candidateField(candidate, 'type') === 'relay',
        timeoutMs,
      ).then((outcome) => ({
        path,
        available: outcome.ms !== null,
        firstCandidateMs: outcome.ms,
        detail: outcome.detail,
      })),
    )
  }

  const [paths, devices] = await Promise.all([
    Promise.all(jobs),
    options.checkDevices === true ? checkDevices() : Promise.resolve(null),
  ])

  paths.sort((a, b) => PREFERENCE.indexOf(a.path) - PREFERENCE.indexOf(b.path))
  const bestPath = PREFERENCE.find((path) =>
    paths.some((result) => result.path === path && result.available),
  )

  const partial = { signalling, paths, devices }
  return {
    ...partial,
    bestPath: bestPath ?? null,
    callable: signalling.reachable && bestPath !== undefined,
    summary: summarise(partial),
  }
}
