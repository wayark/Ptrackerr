import type { Parcel, RequiredAction, Status, TrackingNumber } from 'shared'

export const STATUS_LABEL: Record<Status, string> = {
  announced: 'Annoncé',
  in_transit: 'En transit',
  customs: 'En douane',
  out_for_delivery: 'En livraison',
  available_for_pickup: 'À retirer',
  delivered: 'Livré',
  exception: 'Problème',
  unknown: 'Inconnu',
}

export type Tone = 'action' | 'moving' | 'done' | 'problem' | 'dim'

export function tone(status: Status): Tone {
  if (status === 'available_for_pickup') return 'action'
  if (status === 'delivered') return 'done'
  if (status === 'exception') return 'problem'
  return status === 'unknown' || status === 'announced' ? 'dim' : 'moving'
}

export const CARRIER_LABEL: Record<string, string> = {
  cainiao: 'Cainiao',
  chronopost: 'Chronopost',
  colissimo: 'Colissimo',
  dhl: 'DHL',
  mondialrelay: 'Mondial Relay',
  amazon: 'Amazon',
}
export const carrierLabel = (carrier: string | null) => (carrier ? (CARRIER_LABEL[carrier] ?? carrier) : 'Transporteur inconnu')

export function title(parcel: Parcel): string {
  return parcel.label ?? parcel.merchant ?? (parcel.trackingNumbers[0] ? `Colis ${carrierLabel(parcel.trackingNumbers[0].carrier)}` : 'Colis')
}

const countries = new Intl.DisplayNames('fr', { type: 'region' })

/** Carriers shout: "DUBAI WORLD CENTRAL" becomes "Dubai World Central", and "FR" becomes "France". */
export function placeName(place: string): string {
  if (/^[A-Z]{2}$/.test(place)) return countries.of(place) ?? place
  return place.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
}

export type Group = 'todo' | 'active' | 'stale' | 'delivered'
export const GROUP_LABEL: Record<Group, string> = { todo: 'À faire', active: 'En cours', stale: 'Sans nouvelles', delivered: 'Livrés' }

export function groupOf(parcel: Parcel): Group {
  if (parcel.status === 'delivered') return 'delivered'
  if (parcel.stale) return 'stale'
  return parcel.actions.length > 0 || parcel.status === 'available_for_pickup' ? 'todo' : 'active'
}

const ORDER: Status[] = ['available_for_pickup', 'out_for_delivery', 'exception', 'customs', 'in_transit', 'announced', 'unknown', 'delivered']
const deadline = (p: Parcel) => p.actions.map((a) => a.deadline ?? '9999').sort()[0] ?? '9999'

export function groupParcels(parcels: Parcel[]): Record<Group, Parcel[]> {
  const groups: Record<Group, Parcel[]> = { todo: [], active: [], stale: [], delivered: [] }
  for (const parcel of parcels) groups[groupOf(parcel)].push(parcel)
  const recent = (a: Parcel, b: Parcel) => b.updatedAt.localeCompare(a.updatedAt)
  groups.todo.sort((a, b) => deadline(a).localeCompare(deadline(b)) || recent(a, b))
  groups.active.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || recent(a, b))
  groups.stale.sort(recent)
  groups.delivered.sort(recent)
  return groups
}

export const ACTION_LABEL: Record<RequiredAction['type'], string> = {
  pickup: 'Colis à retirer',
  customs: 'Droits de douane à payer',
  address: 'Adresse à confirmer',
}

const DAY = 86_400_000
const localDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())

/** "jusqu'à demain", "délai dépassé (24 déc.)" */
export function deadlineText(value: string, now = new Date()): string {
  const day = new Date(`${value}T00:00:00Z`)
  const days = Math.round((day.getTime() - localDay(now)) / DAY)
  const date = day.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  if (days < 0) return `délai dépassé (${date})`
  if (days === 0) return "dernier jour aujourd'hui"
  return days === 1 ? `jusqu'à demain (${date})` : `jusqu'au ${date} (${days} jours)`
}

/** "vendredi 8 janvier (dans 3 jours)" */
export function arrivalText(value: string, now = new Date()): string {
  const day = new Date(`${value}T00:00:00Z`)
  const days = Math.round((day.getTime() - localDay(now)) / DAY)
  const date = day.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  if (days < 0) return `${date} (date dépassée)`
  return `${date} (${days === 0 ? "aujourd'hui" : days === 1 ? 'demain' : `dans ${days} jours`})`
}

export function ago(iso: string, now = new Date()): string {
  const minutes = Math.round((now.getTime() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return "à l'instant"
  if (minutes < 60) return `il y a ${minutes} min`
  if (minutes < 24 * 60) return `il y a ${Math.floor(minutes / 60)} h`
  const days = Math.round((localDay(now) - localDay(new Date(iso))) / DAY)
  return days <= 1 ? 'hier' : `il y a ${days} jours`
}

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Official tracking pages only: links found in mails are never shown. */
export function trackingUrl({ number, carrier }: Pick<TrackingNumber, 'number' | 'carrier'>): string | null {
  const n = encodeURIComponent(number)
  switch (carrier) {
    case 'cainiao':
      return `https://global.cainiao.com/newDetail.htm?mailNoList=${n}`
    case 'chronopost':
      return `https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=${n}`
    case 'colissimo':
      return `https://www.laposte.fr/outils/suivre-vos-envois?code=${n}`
    case 'dhl':
      return `https://www.dhl.com/fr-fr/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`
    case 'mondialrelay':
      return `https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=${n}`
    default:
      return null
  }
}
