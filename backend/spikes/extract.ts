export interface Candidate {
  kind: 'upu' | 'colissimo' | 'cainiao' | 'amazon-order' | 'url-param' | 'keyword'
  value: string
  source: 'text' | 'url'
}

const PATTERNS: [Candidate['kind'], RegExp][] = [
  ['upu', /\b[A-Z]{2}\d{9}[A-Z]{2}\b/g],
  ['colissimo', /\b\d[A-Z]\d{11}\b/g],
  ['cainiao', /\b(?:LP\d{14,18}|CN[A-Z]{2}\d{9,}[A-Z]{0,3}|DO[A-Z]{2}\d{13}[A-Z]{2})\b/g],
  ['amazon-order', /\b\d{3}-\d{7}-\d{7}\b/g],
]

// Any reference-looking token right after a tracking keyword.
const KEYWORD =
  /(?:suivi|tracking(?: number)?|colis|parcel|shipment)[^\S\n]*(?:n[°o]|num[ée]ro|number)?[^\S\n]*[:#]?\s*([A-Z0-9]{8,30})\b/gi

// Link parameters known to carry a tracking number (DHL, Mondial Relay, Cainiao).
const URL_PARAMS = /[?&](?:tracking-?id|trackingnumber|numeroexpedition|mailnolist)=([A-Z0-9]{8,30})(?=&|#|$)/gi

/** UPU S10 check digit: rules out look-alikes such as order references. */
export function isValidUpu(value: string): boolean {
  const digits = value.slice(2, 11)
  const sum = [8, 6, 4, 2, 3, 5, 9, 7].reduce((acc, w, i) => acc + w * Number(digits[i]), 0)
  const check = 11 - (sum % 11)
  return Number(digits[8]) === (check === 10 ? 0 : check === 11 ? 5 : check)
}

function decode(url: string): string {
  try {
    return decodeURIComponent(url)
  } catch {
    return url
  }
}

export function findCandidates(text: string, urls: string[]): Candidate[] {
  const found = new Map<string, Candidate>()
  const scan = (input: string, source: Candidate['source']) => {
    for (const [kind, pattern] of PATTERNS) {
      for (const [value] of input.matchAll(pattern)) {
        if (kind === 'upu' && !isValidUpu(value)) continue
        if (!found.has(value)) found.set(value, { kind, value, source })
      }
    }
  }
  scan(text, 'text')
  for (const url of urls) {
    const decoded = decode(url)
    scan(decoded, 'url')
    for (const match of decoded.matchAll(URL_PARAMS)) {
      const value = match[1]!.toUpperCase()
      if (/\d{5}/.test(value) && !found.has(value)) found.set(value, { kind: 'url-param', value, source: 'url' })
    }
  }
  for (const match of text.matchAll(KEYWORD)) {
    const value = match[1]!.toUpperCase()
    if ((value.match(/\d/g)?.length ?? 0) >= 6 && !found.has(value)) {
      found.set(value, { kind: 'keyword', value, source: 'text' })
    }
  }
  return [...found.values()]
}

export function extractUrls(html: string): string[] {
  return [...html.matchAll(/href\s*=\s*["'](https?:\/\/[^"']+)["']/gi)].map((m) =>
    m[1]!.replaceAll('&amp;', '&'),
  )
}

// Order matters: the first match wins.
const TYPES: [string, RegExp][] = [
  ['enquête', /satisfaction|votre avis|enquête|évaluez/i],
  ['douane', /douane|dédouanement|customs|droits et taxes/i],
  ['retrait', /pickup|point (?:de )?(?:retrait|relais)|à retirer|disponible (?:en|dans|au)/i],
  ['livré', /(?:été|est|bien) livré|delivered|livraison effectuée/i],
  ['en livraison', /en cours de livraison|out for delivery|livré aujourd/i],
  ['expédié', /expédi|shipped|en route|pris en charge|en chemin/i],
]

/** The subject is far more reliable than the body, so it is tried first. */
export function guessType(subject: string, text: string): string {
  for (const input of [subject, text]) {
    const match = TYPES.find(([, pattern]) => pattern.test(input))
    if (match) return match[0]
  }
  return 'inconnu'
}

export function mask(value: string): string {
  return value.length <= 6 ? '***' : `${value.slice(0, 2)}${'*'.repeat(value.length - 4)}${value.slice(-2)}`
}
