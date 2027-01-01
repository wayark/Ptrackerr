const key = (name: string) => name.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '')

const CODES = new Map<string, string>([
  ['mainlandchina', 'CN'], ['chinecontinentale', 'CN'], ['hongkong', 'HK'], ['usa', 'US'],
  ['unitedstatesofamerica', 'US'], ['uk', 'GB'], ['czechrepublic', 'CZ'], ['koreatherepublicof', 'KR'], ['turkey', 'TR'],
])
const VALID = new Set<string>()
const NOT_COUNTRIES = /^(?:ZZ|XA|XB|EU|EZ|UN|QO)$/

for (const language of ['en', 'fr']) {
  const names = new Intl.DisplayNames(language, { type: 'region' })
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b)
      const name = names.of(code)
      // Former codes are still named: DD, East Germany, is displayed as "Germany".
      const current = new Intl.Locale(`und-${code}`).region === code
      if (!name || name === code || !current || NOT_COUNTRIES.test(code)) continue
      VALID.add(code)
      if (!CODES.has(key(name))) CODES.set(key(name), code)
    }
  }
}

/** Accepts "FR", "France", "Allemagne" or "HONG KONG SAR, CHINA". */
export function countryCode(value: string | null | undefined): string | undefined {
  const text = value?.trim() ?? ''
  return VALID.has(text) ? text : CODES.get(key(text))
}
