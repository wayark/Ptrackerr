import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Parcel } from 'shared'
import styles from './GlobeFrame.module.css'

const GlobeView = lazy(() => import('./GlobeView.tsx'))
const Message = ({ children }: { children: ReactNode }) => <p className={styles.message}>{children}</p>

export interface Space {
  width: number
  height: number
  /** Width left between the panels. */
  freeWidth: number
  /** From the centre of the page to the centre of that part, in pixels. */
  offset: [x: number, y: number]
}

/** The list stays usable whatever happens to the globe. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? <Message>Le globe ne peut pas s'afficher sur cet appareil.</Message> : this.props.children
  }
}

export function GlobeFrame(props: { parcels: Parcel[]; selected: Parcel | null; group: Parcel[] | null; onSelect: (id: number) => void }) {
  const stage = useRef<HTMLElement>(null)
  const [size, setSize] = useState<Space>({ width: 0, height: 0, freeWidth: 0, offset: [0, 0] })
  const free = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry!.contentRect.width)
      const { offsetLeft, offsetWidth } = free.current!
      setSize({ width, height: Math.floor(entry!.contentRect.height), freeWidth: offsetWidth, offset: [offsetLeft + offsetWidth / 2 - width / 2, 0] })
    })
    observer.observe(stage.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <main ref={stage} className={styles.stage}>
      <div ref={free} className={styles.free} />
      <Boundary>
        <Suspense fallback={<Message>Chargement du globe...</Message>}>{size.width > 0 && <GlobeView {...size} {...props} />}</Suspense>
      </Boundary>
    </main>
  )
}
