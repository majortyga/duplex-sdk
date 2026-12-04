/**
 * Which network path a call is actually using.
 *
 * Read from the WebRTC stats of the selected ICE candidate pair:
 *
 *   direct  a host candidate - same network, or a public IP
 *   stun    a server-reflexive candidate - through NAT, no relay
 *   relay   through the TURN server
 *
 * This is how you prove TURN works: join with `forceRelay: true` and check
 * that `route` is `relay`. Anything else means the relay was never used.
 */

export interface ConnectionInfo {
  route: 'direct' | 'stun' | 'relay' | 'unknown'
  /** Transport between this device and the first hop. */
  protocol: 'udp' | 'tcp' | 'unknown'
  /** For a relay, how this device reaches the TURN server. */
  relayProtocol: 'udp' | 'tcp' | 'tls' | null
  /** Round trip to the media server, from ICE consent checks. */
  rttMs: number | null
}

type Stat = Record<string, unknown> & { id: string; type: string }

const UNKNOWN: ConnectionInfo = {
  route: 'unknown',
  protocol: 'unknown',
  relayProtocol: null,
  rttMs: null,
}

/** Checks the two fields Stat promises, rather than asserting them. */
function isStat(value: unknown): value is Stat {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'type' in value &&
    typeof value.type === 'string'
  )
}

function asStats(report: Iterable<unknown>): Map<string, Stat> {
  const byId = new Map<string, Stat>()
  for (const entry of report) {
    // An RTCStatsReport iterates as [id, stat] pairs; accept bare stats too.
    const stat = Array.isArray(entry) ? entry[1] : entry
    if (isStat(stat)) {
      byId.set(stat.id, stat)
    }
  }
  return byId
}

function selectedPair(stats: Map<string, Stat>): Stat | undefined {
  // Chrome and Safari name the selected pair on the transport.
  for (const stat of stats.values()) {
    if (stat.type === 'transport' && typeof stat['selectedCandidatePairId'] === 'string') {
      const pair = stats.get(stat['selectedCandidatePairId'])
      if (pair !== undefined) return pair
    }
  }
  // Firefox has no transport stats; it flags the pair itself.
  for (const stat of stats.values()) {
    if (
      stat.type === 'candidate-pair' &&
      (stat['selected'] === true || (stat['nominated'] === true && stat['state'] === 'succeeded'))
    ) {
      return stat
    }
  }
  return undefined
}

export function connectionInfoFromStats(report: Iterable<unknown> | undefined): ConnectionInfo {
  if (report === undefined) return UNKNOWN
  const stats = asStats(report)
  const pair = selectedPair(stats)
  if (pair === undefined) return UNKNOWN

  const local =
    typeof pair['localCandidateId'] === 'string' ? stats.get(pair['localCandidateId']) : undefined
  if (local === undefined) return UNKNOWN

  const type = local['candidateType']
  const route =
    type === 'relay'
      ? 'relay'
      : type === 'srflx' || type === 'prflx'
        ? 'stun'
        : type === 'host'
          ? 'direct'
          : 'unknown'
  const protocol =
    local['protocol'] === 'udp' || local['protocol'] === 'tcp' ? local['protocol'] : 'unknown'
  const relay = local['relayProtocol']
  const relayProtocol =
    route === 'relay' && (relay === 'udp' || relay === 'tcp' || relay === 'tls') ? relay : null
  const rtt = pair['currentRoundTripTime']

  return {
    route,
    protocol,
    relayProtocol,
    rttMs: typeof rtt === 'number' ? Math.round(rtt * 1000) : null,
  }
}
