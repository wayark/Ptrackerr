import { BufferGeometry, Color, Float32BufferAttribute, Group, Points, PointsMaterial } from 'three'

/** Far beyond the farthest camera position, so that zooming never goes past them. */
const RADIUS = 20_000
const COLOR = new Color('#dde6e0')

function layer(count: number, size: number, dimmest: number, brightest: number): Points {
  const positions: number[] = []
  const colors: number[] = []
  for (let i = 0; i < count; i++) {
    // Evenly spread over the sphere: a random latitude would crowd the poles.
    const y = Math.random() * 2 - 1
    const angle = Math.random() * 2 * Math.PI
    const ring = Math.sqrt(1 - y * y)
    positions.push(RADIUS * ring * Math.cos(angle), RADIUS * y, RADIUS * ring * Math.sin(angle))
    const { r, g, b } = COLOR.clone().multiplyScalar(dimmest + Math.random() * (brightest - dimmest))
    colors.push(r, g, b)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  // Square points of a fixed size in pixels, like the font.
  return new Points(geometry, new PointsMaterial({ size, sizeAttenuation: false, vertexColors: true }))
}

/** Stars around the globe: the camera turns around it, so they move on their own. */
export function createStars(): { stars: Group; dispose: () => void } {
  const layers = [layer(1700, 1, 0.03, 0.2), layer(600, 2, 0.03, 0.2), layer(160, 2, 0.25, 0.6), layer(140, 3, 0.4, 0.9)]
  const stars = new Group().add(...layers)
  return {
    stars,
    dispose: () => {
      for (const points of layers) {
        points.geometry.dispose()
        ;(points.material as PointsMaterial).dispose()
      }
    },
  }
}
