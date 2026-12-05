/**
 * What a call costs, from the published rates.
 *
 * Money is kobo as scaled integers - the API sends rates as decimal strings
 * with up to six places, and a float here would drift on exactly the figures
 * people check against an invoice. Everything below is BigInt at 1e6 scale.
 */

export interface Rates {
  /** Kobo per participant-minute, as a decimal string. */
  audio: string
  video: string
  /** Kobo per minute of the room, shared by everyone in it. */
  recording: string
  /** Free credit each month, in kobo. */
  monthlyCredit: string
  /** True when these are the built-in defaults rather than the live rates. */
  fallback: boolean
}

/** The defaults, used when the live rates cannot be fetched. */
export const DEFAULT_RATES: Rates = {
  audio: '30',
  video: '50',
  recording: '10',
  monthlyCredit: '100000',
  fallback: true,
}

const SCALE = 1_000_000n

export function toScaled(value: string): bigint {
  const match = /^(\d{1,15})(?:\.(\d{1,6}))?$/.exec(value.trim())
  if (match === null) throw new RangeError(`"${value}" is not a kobo amount`)
  const whole = BigInt(match[1] ?? '0')
  const fraction = BigInt((match[2] ?? '').padEnd(6, '0') || '0')
  return whole * SCALE + fraction
}

/** `1234500000n` → "₦1,234.50", rounded to the nearest kobo (half up). */
export function naira(scaled: bigint): string {
  const kobo = (scaled + SCALE / 2n) / SCALE
  const whole = kobo / 100n
  const cents = (kobo % 100n).toString().padStart(2, '0')
  return `₦${whole.toLocaleString('en-NG')}.${cents}`
}

export interface EstimateInput {
  /** People on each call, counted by participant-minutes. */
  participants: number
  /** Length of each call, in minutes. */
  minutes: number
  /** Calls in a month. */
  calls: number
  video: boolean
  recording: boolean
}

export interface Estimate {
  participantMinutes: number
  roomMinutes: number
  talkCost: string
  recordingCost: string
  gross: string
  freeCredit: string
  payable: string
  /** Minutes of this kind of call the free credit alone would cover. */
  freeCallsCovered: number
  note: string
}

export function estimate(input: EstimateInput, rates: Rates): Estimate {
  const perParticipantMinute = toScaled(input.video ? rates.video : rates.audio)
  const participantMinutes = input.participants * input.minutes * input.calls
  const roomMinutes = input.minutes * input.calls

  // Whole minutes only: the figures people compare against are monthly totals,
  // and an estimate that pretends to fractional precision is false confidence.
  const talk = perParticipantMinute * BigInt(participantMinutes)
  const rec = input.recording ? toScaled(rates.recording) * BigInt(roomMinutes) : 0n
  const gross = talk + rec
  const credit = toScaled(rates.monthlyCredit)
  const payable = gross > credit ? gross - credit : 0n

  const perCall =
    perParticipantMinute * BigInt(input.participants * input.minutes) +
    (input.recording ? toScaled(rates.recording) * BigInt(input.minutes) : 0n)

  return {
    participantMinutes,
    roomMinutes,
    talkCost: naira(talk),
    recordingCost: naira(rec),
    gross: naira(gross),
    freeCredit: naira(gross < credit ? gross : credit),
    payable: naira(payable),
    freeCallsCovered: perCall === 0n ? 0 : Number(credit / perCall),
    note: rates.fallback
      ? 'Uses the default rates (audio ₦0.30, video ₦0.50, recording ₦0.10 per minute); live rates could not be fetched, so check the pricing page.'
      : 'Uses the live published rates. A discount on your account, if any, is not included.',
  }
}
