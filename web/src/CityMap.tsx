import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { Crosshair, Layers, Minus, Plus, X } from 'lucide-react'
import { km, labels, reason, type Case, type Need, type Point, type Shift, type Site } from './model'
import 'leaflet/dist/leaflet.css'

const coords = (p: Pick<Point, 'x' | 'y'>): L.LatLngTuple => [-p.y, p.x]
const bounds = L.latLngBounds([590, -390], [-1610, 1810])
const names: [number, number, string, string?][] = [
  [483, 83, 'NEW DELHI', 'capital'],
  [486, 164, 'India Gate', 'landmark'],
  [402, 328, 'Lodhi Garden', 'park'],
  [670, 340, 'Humayun’s Tomb', 'landmark'],
  [375, 441, 'LODHI COLONY'],
  [582, 445, 'JANGPURA'],
  [712, 388, 'NIZAMUDDIN'],
  [742, 470, 'SARAI KALE KHAN'],
  [518, 522, 'DEFENCE COLONY'],
  [319, 533, 'KIDWAI NAGAR'],
  [493, 569, 'SOUTH EXTENSION'],
  [613, 589, 'LAJPAT NAGAR'],
  [825, 297, 'Yamuna River', 'river'],
  [197, 493, 'SAROJINI NAGAR'],
  [228, 447, 'SAFDARJUNG'],
  [112, 355, 'CHANAKYAPURI'],
  [233, 229, 'NEW MOTI BAGH'],
  [670, 203, 'Delhi Zoo', 'park'],
  [409, 246, 'KHAN MARKET'],
  [306, 592, 'AIIMS', 'landmark'],
  [745, 611, 'ASHRAM'],
  [923, 498, 'MAYUR VIHAR'],
  [184, 683, 'GREEN PARK'],
  [328, 742, 'HAUZ KHAS'],
  [535, 705, 'GREATER KAILASH'],
  [694, 745, 'NEHRU PLACE'],
  [922, 712, 'OKHLA'],
  [88, 603, 'R K PURAM'],
  [935, 145, 'PATPARGANJ'],
  [200, 65, 'PRESIDENT’S ESTATE'],
  [405, 838, 'CHIRAG DELHI'],
  [518, 467, 'Lodhi Road', 'road'],
  [569, 598, 'Ring Road', 'road'],
  [336, 329, 'Aurobindo Marg', 'vertical'],
  [672, 523, 'Mathura Road', 'tilt'],
  [113, 536, 'Ring Road', 'road'],
  [875, 458, 'DND Flyway', 'tilt'],
  [531, 213, 'Shah Jahan Road', 'tilt'],
  [326, 627, 'Sri Aurobindo Marg', 'vertical'],
  [204, 304, 'Nehru Park', 'park'],
  [869, 228, 'Akshardham', 'landmark'],
  [488, 631, 'ANDREWS GANJ'],
]
const icon = (paths: string) =>
  `<svg class="lucide" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${paths}</svg>`
const bed = icon('<path d="M4 12V7q0-2 2-2h12q2 0 2 2v5M2 19v-5q0-3 3-3h14q3 0 3 3v5M2 17h20M12 5v6"/>')
const tree = icon('<path d="M12 21v-4M6 17a4 4 0 0 1 0-8 6 6 0 0 1 12 0 4 4 0 0 1 0 8Z"/>')
function marker(point: Pick<Point, 'x' | 'y'>, html: string, cls: string, title?: string) {
  return L.marker(coords(point), {
    icon: L.divIcon({ className: cls, html, iconSize: [0, 0] }),
    title,
    keyboard: !!title,
    interactive: !!title,
  })
}
export function CityMap({
  shift,
  need,
  selected,
  choose,
  visible,
  current,
}: {
  shift: Shift
  need: Need
  selected?: Site
  choose: (id: string) => void
  visible: boolean
  current?: Case
}) {
  const el = useRef<HTMLDivElement>(null)
  const ref = useRef<L.Map | null>(null)
  const [layers, setLayers] = useState(false)
  const [matches, setMatches] = useState(false)
  const [showLabels, setLabels] = useState(true)
  const [level, zoom] = useState(0)
  const origin = shift.origins[need.origin]
  const chooseRef = useRef(choose)
  chooseRef.current = choose
  function home() {
    const map = ref.current
    if (!map) return
    const { x: w, y: h } = map.getSize()
    const scale = Math.max(0.73, Math.min(1.65, Math.min(w / 880, h / 695)))
    const center = { x: origin.x + 12, y: origin.y - 12 }
    map.setView(coords(center), Math.log2(scale), { animate: false })
  }
  useEffect(() => {
    const map = L.map(el.current!, {
      crs: L.CRS.Simple,
      attributionControl: false,
      zoomControl: false,
      minZoom: -0.65,
      maxZoom: 1.8,
      maxBounds: bounds,
      maxBoundsViscosity: 1,
      zoomSnap: 0,
      zoomDelta: 0.4,
      zoomAnimation: false,
    })
    ref.current = map
    L.imageOverlay('/delhi.webp', bounds).addTo(map)
    map.on('zoomend', () => zoom(map.getZoom()))
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false })
      if (map.getSize().x) home()
    })
    observer.observe(el.current!)
    home()
    return () => {
      observer.disconnect()
      map.remove()
      ref.current = null
    }
  }, [origin.name])
  useEffect(() => {
    const map = ref.current!
    const group = L.layerGroup().addTo(map)
    if (showLabels)
      names.forEach(([x, y, label, cls = 'district']) => {
        if (level < 0 && ['road', 'vertical', 'tilt'].includes(cls)) return
        marker({ x, y }, `<span>${cls === 'park' ? tree : ''}${label}</span>`, `map-label ${cls}`)
          .setZIndexOffset(-2000)
          .addTo(group)
      })
    return () => {
      group.remove()
    }
  }, [showLabels, level, origin.name])
  // Rebuild markers only when their visible state changes, preserving focus across polls.
  const sites = Object.values(shift.sites)
  const state = sites.map((s) => [s.id, s.free, reason(s, need, shift)]).join('/')
  useEffect(() => {
    const map = ref.current!
    const group = L.layerGroup().addTo(map)
    if (selected) {
      L.polyline([coords(origin), coords(selected)], {
        color: '#e35429',
        weight: 3,
        dashArray: '5 7',
        interactive: false,
      }).addTo(group)
    }
    marker(origin, '<i></i>', 'origin', 'Selected landmark')
      .on('click', home)
      .setZIndexOffset(900)
      .addTo(group)
    for (const s of sites) {
      const why = reason(s, need, shift)
      const active = s.id === selected?.id
      if (matches && why && !active) continue
      const type = active ? 'selected' : why ? 'unavailable' : s.free <= 3 ? 'limited' : 'available'
      const pin = marker(s, `<div class="pin">${bed}</div>`, `map-pin ${type}`, s.name)
        .on('click', () => chooseRef.current(s.id))
        .setZIndexOffset(active ? 1600 : 200)
        .addTo(group)
      pin.getElement()?.setAttribute('aria-label', `${s.name}, ${why || s.free + ' places'}`)
      if (active) {
        const box = document.createElement('div')
        box.className = 'map-tip'
        const title = document.createElement('strong')
        title.textContent = s.name
        const sub = document.createElement('div')
        sub.textContent = current
          ? `${labels[current.state]} · ${current.id}`
          : why || `${s.free} ${s.free === 1 ? 'place' : 'places'} · ${km(origin, s)}`
        box.append(title, sub)
        pin.getElement()?.append(box)
      }
    }
    return () => {
      group.remove()
    }
  }, [state, selected?.id, matches, origin.name, current?.state, current?.id])
  useEffect(() => {
    const m = ref.current!
    if (!visible || !m.getSize().x) return
    m.invalidateSize()
    if (!selected) return
    const p = m.latLngToContainerPoint(coords(selected)),
      size = m.getSize()
    const delta = (a: number, min: number, max: number) => a - Math.max(min, Math.min(max, a))
    m.panBy([delta(p.x, 105, size.x - 105), delta(p.y, 143, size.y - 65)], { animate: false })
  }, [selected?.id, visible, origin.name])
  useEffect(() => {
    if (!showLabels) return
    const map = ref.current!
    const container = map.getContainer()
    // Keep labels clear of pins and one another even on narrow screens.
    function placeLabels() {
      const occupied = Array.from(container.querySelectorAll('.pin, .map-tip, .origin i'), (node) =>
        node.getBoundingClientRect(),
      )
      const texts = Array.from(container.querySelectorAll<HTMLElement>('.map-label span'), (node) => ({
        node,
        rect: node.getBoundingClientRect(),
      }))
      for (const { node, rect } of texts) {
        const hidden = occupied.some(
          (box) =>
            rect.right + 2 > box.left &&
            rect.left - 2 < box.right &&
            rect.top - 2 < box.bottom &&
            rect.bottom + 2 > box.top,
        )
        node.style.visibility = hidden ? 'hidden' : 'visible'
        if (!hidden) occupied.push(rect)
      }
    }
    placeLabels()
    map.on('resize zoomend', placeLabels)
    return () => {
      map.off('resize zoomend', placeLabels)
    }
  }, [showLabels, level, state, selected?.id, matches, origin.name, current?.state, current?.id, visible])
  return (
    <div className="city">
      <div className="map" ref={el} aria-label="Delhi map with simulated shelters" />
      <button
        className="map-button layers"
        aria-label="Map settings"
        aria-expanded={layers}
        onClick={() => setLayers(!layers)}
      >
        {layers ? <X /> : <Layers />}
      </button>
      {layers && (
        <div className="layer-settings">
          <label>
            <input type="checkbox" checked={matches} onChange={() => setMatches(!matches)} /> Matches only
          </label>
          <label>
            <input type="checkbox" checked={showLabels} onChange={() => setLabels(!showLabels)} /> Place
            labels
          </label>
        </div>
      )}
      <div className="map-tools">
        <button className="map-button" onClick={home} aria-label="Center on landmark">
          <Crosshair />
        </button>
        <div>
          <button
            className="map-button"
            aria-label="Zoom in"
            disabled={level >= 1.8}
            onClick={() => ref.current?.zoomIn()}
          >
            <Plus />
          </button>
          <button
            className="map-button"
            aria-label="Zoom out"
            disabled={level <= -0.65}
            onClick={() => ref.current?.zoomOut()}
          >
            <Minus />
          </button>
        </div>
      </div>
      <div className="legend">
        <span>
          <i />
          Available
        </span>
        <span>
          <i />
          Limited
        </span>
        <span>
          <i />
          Unavailable
        </span>
      </div>
      <MapCredit />
    </div>
  )
}

export function MapCredit() {
  return (
    <div className="credit">
      <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
        OpenFreeMap
      </a>{' '}
      ·{' '}
      <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
        © OpenMapTiles
      </a>{' '}
      ·{' '}
      <a href="https://openstreetmap.org/copyright" target="_blank" rel="noreferrer">
        © OpenStreetMap
      </a>
    </div>
  )
}
