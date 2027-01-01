import { convert } from 'html-to-text'
import { simpleParser } from 'mailparser'

export interface Mail {
  messageId: string | null
  date: Date
  from: string
  domain: string
  subject: string
  /** Body on a single line: senders wrap text at arbitrary places. */
  text: string
  urls: string[]
  /** DMARC result computed by Gmail, which proves the sender's domain. */
  authenticated: boolean
}

export function normalize(text: string): string {
  return text
    .replace(/\[?https?:\/\/[^\s\]]+\]?/g, ' ')
    // Unresolved template links, such as AliExpress's "[pkgTrackUrl?...]".
    .replace(/\[[^\s\]]*[?=][^\s\]]*\]/g, ' ')
    .replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function extractUrls(html: string): string[] {
  const urls = [...html.matchAll(/href\s*=\s*["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]!.replaceAll('&amp;', '&'))
  return [...new Set(urls)]
}

export async function parseMail(source: Buffer): Promise<Mail> {
  const parsed = await simpleParser(source)
  const html = parsed.html || ''
  const body = parsed.text?.trim()
    ? parsed.text
    : convert(html, {
        wordwrap: false,
        selectors: [
          { selector: 'a', options: { ignoreHref: true } },
          { selector: 'img', format: 'skip' },
        ],
      })
  const from = parsed.from?.value[0]?.address?.toLowerCase() ?? ''
  // Only the topmost header is written by Gmail; lower ones can be forged.
  const auth = parsed.headerLines.find((h) => h.key === 'authentication-results')?.line ?? ''
  return {
    messageId: parsed.messageId ?? null,
    date: parsed.date ?? new Date(),
    from,
    domain: from.split('@')[1] ?? '',
    subject: normalize(parsed.subject ?? ''),
    text: normalize(body),
    urls: extractUrls(html),
    authenticated: /mx\.google\.com/.test(auth) && /\bdmarc=pass\b/i.test(auth),
  }
}
