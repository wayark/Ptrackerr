import type { Parcel, Position } from 'shared'
import { placeName, title } from './model.ts'

type LatLng = Pick<Position, 'lat' | 'lng'>
const RAD = Math.PI / 180

/** Angle between two places, in degrees. */
export function distance(a: LatLng, b: LatLng): number {
  const h =
    Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lng - a.lng) * RAD) / 2) ** 2
  return (2 * Math.asin(Math.min(1, Math.sqrt(h)))) / RAD
}

export interface Arc {
  startLat: number
  startLng: number
  endLat: number
  endLng: number
  last: boolean
}

export function toArcs(route: Position[]): Arc[] {
  return route.slice(1).map((end, i) => {
    const start = route[i]!
    return { startLat: start.lat, startLng: start.lng, endLat: end.lat, endLng: end.lng, last: i === route.length - 2 }
  })
}

export interface Marker extends LatLng {
  key: string
  text: string | null
  kind: 'parcel' | 'step' | 'current'
  precision: Position['precision']
  parcels: Parcel[]
}

const CLUSTER_GAP = 2
/** Degrees between two names, seen from one globe radius away, for them not to overlap. */
const NAME_GAP = 6

/** Every parcel at its last known place; neighbours share one marker. */
export function overviewMarkers(parcels: Parcel[]): Marker[] {
  const markers: Marker[] = []
  for (const parcel of parcels) {
    const at = parcel.route.at(-1)
    if (!at) continue
    const near = markers.find((m) => distance(m, at) < CLUSTER_GAP)
    if (near) near.parcels.push(parcel)
    else markers.push({ key: `p${parcel.id}`, lat: at.lat, lng: at.lng, text: null, kind: 'parcel', precision: at.precision, parcels: [parcel] })
  }
  // Names only where there is room; the others still have a tooltip, and the list.
  for (const marker of markers) {
    if (marker.parcels.length > 1) marker.text = String(marker.parcels.length)
    else if (markers.every((m) => m === marker || distance(m, marker) > 2 * NAME_GAP)) marker.text = title(marker.parcels[0]!)
  }
  return markers
}

/** The places one parcel went through. Names are dropped where they would overlap. */
export function routeMarkers(parcel: Parcel): Marker[] {
  const current = parcel.route.at(-1)
  if (!current) return []
  const gap = NAME_GAP * frame(parcel.route)!.altitude
  const named: LatLng[] = []
  const seen = new Set<string>()
  const markers: Marker[] = []
  for (const at of [current, ...parcel.route]) {
    const key = `${at.lat},${at.lng}`
    if (seen.has(key)) continue
    seen.add(key)
    // A stop right next to a named place would sit on its name.
    if (named.some((other) => distance(other, at) < gap / 4)) continue
    const free = named.every((other) => distance(other, at) > gap)
    if (free) named.push(at)
    markers.push({
      key,
      lat: at.lat,
      lng: at.lng,
      text: free ? placeName(at.place) : null,
      kind: at === current ? 'current' : 'step',
      precision: at.precision,
      parcels: [parcel],
    })
  }
  return markers
}

/** Several routes at once: each parcel where it is now, and plain dots for its past stops. */
export function groupMarkers(parcels: Parcel[]): Marker[] {
  const markers = overviewMarkers(parcels)
  for (const parcel of parcels) {
    for (const at of parcel.route) {
      if (markers.some((m) => distance(m, at) < CLUSTER_GAP)) continue
      markers.push({ key: `s${at.lat},${at.lng}`, lat: at.lat, lng: at.lng, text: null, kind: 'step', precision: at.precision, parcels: [parcel] })
    }
  }
  return markers
}

/** Camera position showing the whole route. */
export function frame(route: Position[]): { lat: number; lng: number; altitude: number } | null {
  if (route.length === 0) return null
  let [x, y, z] = [0, 0, 0]
  for (const { lat, lng } of route) {
    x += Math.cos(lat * RAD) * Math.cos(lng * RAD)
    y += Math.cos(lat * RAD) * Math.sin(lng * RAD)
    z += Math.sin(lat * RAD)
  }
  // Mean direction; opposite places may cancel out, hence the fallback.
  const center = Math.hypot(x, y, z) < 1e-6 ? route.at(-1)! : { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lng: Math.atan2(y, x) / RAD }
  const radius = Math.max(...route.map((p) => distance(center, p)))
  return { lat: center.lat, lng: center.lng, altitude: Math.min(2.6, Math.max(0.35, 0.3 + radius / 32)) }
}
