import type { CallHint, CallInvitation, OutgoingCallRequest, TelcomBackend } from './types.js'

export interface ServiceRouterOptions {
  /**
   * One backend per product that can ring this app, keyed by the `service` the
   * incoming-call push carries (`duplex`, `frontdesk`, ...).
   */
  services: Record<string, TelcomBackend>
  /** The product used for calls that name none, and when a push names an unknown one. */
  defaultService: string
  /**
   * The one backend that registers this phone's push token. A token belongs to
   * the app, not to a product, so it is registered once: registering it from
   * two products would race over which user it belongs to.
   */
  deviceService?: string
  /**
   * Register this phone's push token with several products. Duplex keeps one
   * user per installation, so this is only safe when every product registers
   * the token under the same Duplex user, which Frontdesk guarantees by letting
   * an owner map each member to the host app's user id. Registration is
   * idempotent. Takes precedence over `deviceService`.
   */
  deviceServices?: readonly string[]
  /** This install's stable id, shared by every product. */
  deviceId?: string
  enableVoIPPush?: boolean
}

/**
 * Lets one app carry calls from several products with exactly one adapter - one
 * PushKit handler, one FCM service, one native call screen. The adapter asks
 * this router for everything; the router asks the product that owns the call.
 *
 * It learns who owns a call from the backend that returned it, so after the
 * first `getCall` every later action (answer, credentials, end) goes to the same
 * place. The first lookup of a call that arrived by push uses the `service` the
 * push carried, which the server sets and a client cannot choose.
 */
export function createServiceRouter(options: ServiceRouterOptions): TelcomBackend {
  const { services, defaultService } = options
  const names = Object.keys(services)
  if (!(defaultService in services)) {
    throw new TypeError(`defaultService "${defaultService}" is not one of the services.`)
  }
  const deviceNames = options.deviceServices ?? [options.deviceService ?? defaultService]
  if (deviceNames.length === 0) {
    throw new TypeError('deviceServices must name at least one service.')
  }
  for (const name of deviceNames) {
    if (!(name in services)) {
      throw new TypeError(`Device service "${name}" is not one of the services.`)
    }
  }

  /** Runs one step per registrant; every one is tried, and the first failure is reported. */
  async function eachRegistrant(step: (backend: TelcomBackend) => Promise<void> | undefined) {
    const results = await Promise.allSettled(deviceNames.map((name) => step(backend(name))))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed !== undefined) throw failed.reason
  }

  const owner = new Map<string, string>()

  function backend(name: string): TelcomBackend {
    const found = services[name]
    if (found === undefined) throw new Error(`No backend for service "${name}".`)
    return found
  }

  /** Remembers which product answered for a call, and tags the invitation with it. */
  function claim(name: string, invitation: CallInvitation): CallInvitation {
    owner.set(invitation.id, name)
    return { ...invitation, service: name }
  }

  function ownerOf(id: string): TelcomBackend {
    return backend(owner.get(id) ?? defaultService)
  }

  const router: TelcomBackend = {
    async createCall(request: OutgoingCallRequest) {
      const name = request.service ?? defaultService
      const { service: _service, ...rest } = request
      return claim(name, await backend(name).createCall(rest))
    },

    async getCall(id: string, hint?: CallHint) {
      const known = owner.get(id)
      const name =
        known ?? (hint?.service !== undefined && hint.service in services ? hint.service : null)
      if (name !== null) return claim(name, await backend(name).getCall(id, hint))
      // A call nobody has claimed yet: ask each product until one knows it.
      let failure: unknown
      for (const candidate of [defaultService, ...names.filter((n) => n !== defaultService)]) {
        try {
          return claim(candidate, await backend(candidate).getCall(id, hint))
        } catch (error) {
          failure = error
        }
      }
      throw failure instanceof Error ? failure : new Error('The call was not found.')
    },

    async acceptCall(id: string) {
      const name = owner.get(id) ?? defaultService
      return claim(name, await ownerOf(id).acceptCall(id))
    },
    getCredentials: (id) => ownerOf(id).getCredentials(id),
    declineCall: (id) => ownerOf(id).declineCall(id),
    cancelCall: (id) => ownerOf(id).cancelCall(id),
    endCall: (id) => ownerOf(id).endCall(id),

    subscribeToCall(id, listener) {
      return ownerOf(id).subscribeToCall(id, (invitation) => {
        listener({ ...invitation, service: owner.get(id) ?? defaultService })
      })
    },

    async getIncomingCall() {
      for (const name of [defaultService, ...names.filter((n) => n !== defaultService)]) {
        const lookup = backend(name).getIncomingCall
        if (lookup === undefined) continue
        const invitation = await lookup.call(backend(name))
        if (invitation !== null) return claim(name, invitation)
      }
      return null
    },

    registerDevice: (device) => eachRegistrant((target) => target.registerDevice?.(device)),
    unregisterDevice: (id) => eachRegistrant((target) => target.unregisterDevice?.(id)),
  }

  return {
    ...router,
    ...(options.deviceId === undefined ? {} : { deviceId: options.deviceId }),
    ...(options.enableVoIPPush === undefined ? {} : { enableVoIPPush: options.enableVoIPPush }),
  }
}
