const PARIS = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' })

/** Some carriers give local times without an offset: read them as Paris time. */
export function toUtc(value: string): string | undefined {
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value)
  const date = new Date(hasOffset ? value : `${value.length === 10 ? `${value}T00:00:00` : value}Z`)
  if (Number.isNaN(date.getTime())) return undefined
  if (hasOffset) return date.toISOString()
  const offset = /GMT([+-])(\d{2}):(\d{2})/.exec(PARIS.format(date))
  const minutes = offset ? (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === '-' ? -1 : 1) : 0
  return new Date(date.getTime() - minutes * 60_000).toISOString()
}
