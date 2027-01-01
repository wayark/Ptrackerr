const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

function iso(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : undefined
}

/** "24 décembre 2026" */
export function parseLongDate(text: string | undefined): string | undefined {
  const match = /(\d{1,2})(?:er)? (\p{L}+) (\d{4})/u.exec(text ?? '')
  const month = MONTHS.indexOf(match?.[2]?.toLowerCase() ?? '') + 1
  return match && month ? iso(Number(match[3]), month, Number(match[1])) : undefined
}

/** "19/12": the year is the one that puts the date on or after the mail. */
export function parseDayMonth(text: string | undefined, sent: Date): string | undefined {
  const match = /(\d{1,2})\/(\d{1,2})/.exec(text ?? '')
  if (!match) return undefined
  const year = sent.getUTCFullYear()
  const date = iso(year, Number(match[2]), Number(match[1]))
  return date && date < sent.toISOString().slice(0, 10) ? iso(year + 1, Number(match[2]), Number(match[1])) : date
}

export function addDays(date: Date, days: number): string {
  return new Date(date.getTime() + days * 86_400_000).toISOString().slice(0, 10)
}
