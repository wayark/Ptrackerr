import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const APP_DIR = `${ROOT}app/dist`

/** An empty line in .env means "not set". */
const optional = z.string().optional().transform((v) => v?.trim() || undefined)

const schema = z.object({
  IMAP_USER: z.string().trim().min(1),
  // Google displays the password in groups of four separated by spaces.
  IMAP_APP_PASSWORD: z.string().transform((v) => v.replace(/\s/g, '')).pipe(z.string().min(1)),
  IMAP_LABEL: z.string().trim().min(1).default('livraison'),
  MAIL_LOOKBACK_DAYS: z.coerce.number().int().positive().default(60),
  SHIP24_API_KEY: optional,
  DEST_POSTCODE: optional,
  SYNC_INTERVAL_HOURS: z.coerce.number().positive().default(2),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
})

const withRoot = (path: string) => (path.startsWith('/') || path === ':memory:' ? path : ROOT + path)

export function databasePath(): string {
  loadEnvFile()
  return withRoot(process.env.DATABASE_PATH?.trim() || 'data/ptrackerr.sqlite')
}

export type Config = z.infer<typeof schema>

export function loadConfig(): Config {
  loadEnvFile()
  const result = schema.safeParse(process.env)
  if (!result.success) {
    // Names only: values may be secrets.
    throw new Error(`Configuration invalide : ${result.error.issues.map((i) => i.path.join('.')).join(', ')}`)
  }
  return result.data
}

function loadEnvFile(): void {
  if (existsSync(`${ROOT}.env`)) process.loadEnvFile(`${ROOT}.env`)
}
