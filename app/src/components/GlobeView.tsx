import { useEffect, useMemo, useRef, useState } from 'react'
import Globe, { type GlobeMethods } from 'react-globe.gl'
import type { Parcel } from 'shared'
import { MeshPhongMaterial } from 'three'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import worldUrl from 'world-atlas/countries-50m.json?url'
import { frame, groupMarkers, overviewMarkers, routeMarkers, toArcs, type Arc, type Marker } from '../geo.ts'
import { groupOf, title, tone } from '../model.ts'
import { createStars } from '../stars.ts'
import type { Space } from './GlobeFrame.tsx'
import './GlobeView.css'

const OCEAN = '#0c1a13'
const LAND = '#868c88'
const BORDER = '#4b534e'
const TONES = { action: '#ffb02e', moving: '#5fe38f', done: '#a9c9b2', problem: '#ff7d6b', dim: '#96a59b' }
const HOME = { lat: 34, lng: 45, altitude: 1.7 }
/** How long the globe keeps turning once released, in seconds. */
const GLIDE = 0.7

interface RouteArc extends Arc {
  color: string
  moving: boolean
}

interface Props extends Space {
  parcels: Parcel[]
  selected: Parcel | null
  /** Parcels of the category to show, if one is chosen. */
  group: Parcel[] | null
  onSelect: (id: number) => void
}

export default function GlobeView({ width, height, freeWidth, offset, parcels, selected, group, onSelect }: Props) {
  const globe = useRef<GlobeMethods | undefined>(undefined)
  const [ready, setReady] = useState(false)
  const [countries, setCountries] = useState<object[]>([])
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const ocean = useMemo(() => new MeshPhongMaterial({ color: OCEAN, shininess: 4 }), [])

  useEffect(() => {
    let active = true
    fetch(worldUrl)
      .then((r) => r.json() as Promise<Topology<{ countries: GeometryCollection }>>)
      .then((world) => active && setCountries(feature(world, world.objects.countries).features))
      .catch(() => {}) // Without borders, parcels are still placed correctly.
    return () => {
      active = false
    }
  }, [])

  const markers = useMemo(
    () =>
      selected?.route.length
        ? routeMarkers(selected)
        : group
          ? groupMarkers(group)
          : overviewMarkers(parcels.filter((p) => groupOf(p) !== 'delivered')),
    [parcels, selected, group],
  )
  const routed = useMemo(() => (selected ? [selected] : (group ?? [])), [selected, group])
  const arcs = useMemo(
    () =>
      routed.flatMap((parcel) =>
        toArcs(parcel.route).map((arc): RouteArc => ({
          ...arc,
          color: TONES[tone(parcel.status)],
          moving: arc.last && !still && parcel.status !== 'delivered',
        })),
      ),
    [routed, still],
  )
  const view = frame(routed.flatMap((p) => p.route))

  const narrow = useRef(1)
  narrow.current = Math.max(1, height / Math.max(1, freeWidth))

  // Keyed on the route itself, so that a refresh does not move a camera I placed by hand.
  const target = JSON.stringify(view)
  useEffect(() => {
    if (!ready) return
    const { altitude, ...center } = (JSON.parse(target) as typeof HOME | null) ?? HOME
    // The altitude is meant for the height: step back when the space is narrower.
    globe.current?.pointOfView({ ...center, altitude: (1 + altitude) * narrow.current - 1 }, still ? 0 : 900)
  }, [ready, target, still])

  // The library slows the globe down by a fixed share per frame, so a fast screen would stop it sooner.
  useEffect(() => {
    if (!ready || still) return
    const controls = globe.current!.controls()
    let last = performance.now()
    let request = requestAnimationFrame(function tick(now) {
      controls.dampingFactor = 1 - Math.exp(-Math.min(100, Math.max(1, now - last)) / 1000 / GLIDE)
      last = now
      request = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(request)
  }, [ready, still])

  useEffect(() => {
    if (!ready) return
    const scene = globe.current!.scene()
    const { stars, dispose } = createStars()
    scene.add(stars)
    return () => {
      scene.remove(stars)
      dispose()
    }
  }, [ready])

  const element = (data: object): HTMLElement => {
    const marker = data as Marker
    const first = marker.parcels[0]!
    const root = document.createElement('div')
    const node = document.createElement(marker.kind === 'parcel' ? 'button' : 'div')
    node.className = 'marker'
    node.dataset.kind = marker.kind
    node.dataset.precision = marker.precision
    node.style.setProperty('--tone', TONES[tone(first.status)])
    if (marker.text) {
      const label = document.createElement('span')
      label.textContent = marker.text
      node.append(label)
    }
    if (marker.kind === 'parcel') {
      node.style.pointerEvents = 'auto'
      node.title = marker.parcels.map(title).join(', ')
      node.setAttribute('aria-label', node.title)
      node.addEventListener('click', () => onSelect(first.id))
    }
    root.append(node)
    return root
  }

  // Line width is an angle: without this, it would look thicker when zoomed in.
  const stroke = 0.28 * (view?.altitude ?? 1)
  return (
    <Globe
      ref={globe}
      width={width}
      height={height}
      globeOffset={offset}
      // Looking for the country under the mouse is slow, and nothing uses it: markers are plain buttons.
      enablePointerInteraction={false}
      onGlobeReady={() => setReady(true)}
      backgroundColor="rgba(0,0,0,0)"
      globeMaterial={ocean}
      showAtmosphere
      atmosphereColor="#a0a5a2"
      atmosphereAltitude={0.15}
      polygonsData={countries}
      polygonCapColor={() => LAND}
      polygonSideColor={() => BORDER}
      polygonStrokeColor={() => BORDER}
      polygonAltitude={0.004}
      polygonsTransitionDuration={0}
      arcsData={arcs}
      arcColor={(a: object) => (a as RouteArc).color}
      arcStroke={stroke}
      arcAltitudeAutoScale={0.35}
      arcDashLength={(a: object) => ((a as RouteArc).moving ? 0.12 : 1)}
      arcDashGap={(a: object) => ((a as RouteArc).moving ? 0.06 : 0)}
      arcDashAnimateTime={(a: object) => ((a as RouteArc).moving ? 9000 : 0)}
      arcsTransitionDuration={0}
      htmlElementsData={markers}
      htmlAltitude={0.01}
      htmlElement={element}
      htmlTransitionDuration={0}
    />
  )
}
