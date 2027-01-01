import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('../../', import.meta.url))

export function loadEnv(): void {
  process.loadEnvFile(`${ROOT}.env`)
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    console.error(`${name} est vide dans ${ROOT}.env`)
    process.exit(1)
  }
  return value
}
