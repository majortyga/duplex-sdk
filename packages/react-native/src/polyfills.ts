/**
 * Web globals that livekit-client needs and Hermes does not provide.
 *
 * livekit-client declares `class DeferrableMapAbortError extends DOMException`
 * at module top level, so on Hermes, which has no DOMException, merely
 * importing it throws "Property 'DOMException' doesn't exist" and the app's
 * screens fail to load. `src/index.ts` imports this module before anything that
 * loads livekit-client, so apps need no Metro or Babel setup of their own.
 *
 * The polyfill is installed only when DOMException is missing: a runtime that
 * has one, or an app that installed its own first, keeps it.
 */

/** Legacy `code` values for the WebIDL error names that define one. */
const LEGACY_CODES: Readonly<Record<string, number>> = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
  WrongDocumentError: 4,
  InvalidCharacterError: 5,
  NoModificationAllowedError: 7,
  NotFoundError: 8,
  NotSupportedError: 9,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidModificationError: 13,
  NamespaceError: 14,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
  SecurityError: 18,
  NetworkError: 19,
  AbortError: 20,
  URLMismatchError: 21,
  QuotaExceededError: 22,
  TimeoutError: 23,
  InvalidNodeTypeError: 24,
  DataCloneError: 25,
}

/** A minimal DOMException: an Error with a WebIDL name and legacy code. */
export class DOMExceptionPolyfill extends Error {
  constructor(message?: string, name?: string) {
    super(message === undefined ? '' : String(message))
    // Keep subclasses (such as livekit-client's) on their own prototype when a
    // compiled class wrapper resets it.
    Object.setPrototypeOf(this, new.target.prototype)
    Object.defineProperty(this, 'name', {
      value: name === undefined ? 'Error' : String(name),
      writable: true,
      configurable: true,
    })
  }

  get code(): number {
    return LEGACY_CODES[this.name] ?? 0
  }
}

/**
 * Installs the polyfill on `target` when it has no DOMException. Returns
 * whether it installed one.
 */
export function installDOMException(target: object = globalThis): boolean {
  if (typeof Reflect.get(target, 'DOMException') !== 'undefined') return false
  Object.defineProperty(target, 'DOMException', {
    value: DOMExceptionPolyfill,
    writable: true,
    configurable: true,
  })
  return true
}

installDOMException()
