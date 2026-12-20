import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import { Maximize, Minus, Plus } from 'lucide-react'
import { MapCredit } from './CityMap'
import { entryLabel, locations, type Mapped } from './directory'

// Outer edges of OpenFreeMap tiles 2920–2929 / 1703–1712, zoom 12.
const bounds = L.latLngBounds([28.22697004, 76.640625], [28.99853181, 77.51953125])
const areas: [string, number, number][] = [
  ['DELHI', 28.651, 77.187],
  ['NEW DELHI', 28.611, 77.209],
  ['NOIDA', 28.566, 77.341],
  ['GURUGRAM', 28.464, 77.027],
  ['Ghaziabad', 28.671, 77.437],
  ['Faridabad', 28.409, 77.319],
  ['Rohini', 28.735, 77.106],
  ['Bawana', 28.795, 77.04],
  ['Badli', 28.743, 77.157],
  ['Burari', 28.753, 77.198],
  ['Narela', 28.852, 77.093],
  ['Sultanpuri', 28.699, 77.058],
  ['Shahdara', 28.679, 77.289],
  ['Loni', 28.751, 77.289],
  ['Karol Bagh', 28.653, 77.19],
  ['Pitampura', 28.698, 77.138],
  ['Shalimar Bagh', 28.718, 77.166],
  ['Vasant Kunj', 28.529, 77.153],
  ['Dwarka', 28.583, 77.046],
  ['Palam', 28.586, 77.084],
  ['Najafgarh', 28.611, 76.987],
  ['Janakpuri', 28.621, 77.086],
  ['Patel Nagar', 28.646, 77.164],
  ['Paschim Vihar', 28.669, 77.102],
  ['Green Park', 28.558, 77.203],
  ['Lajpat Nagar', 28.567, 77.244],
  ['Okhla', 28.551, 77.283],
  ['Chhatarpur', 28.506, 77.178],
  ['Saket', 28.524, 77.214],
  ['Kalkaji', 28.541, 77.259],
  ['Delhi Cantonment', 28.593, 77.134],
  ['Mayur Vihar', 28.607, 77.297],
  ['Preet Vihar', 28.64, 77.295],
  ['Badarpur', 28.496, 77.299],
  ['Kapas Hera', 28.528, 77.059],
  ['Nangloi', 28.684, 77.064],
  ['Kashmere Gate', 28.669, 77.23],
  ['Connaught Place', 28.632, 77.217],
  ['Civil Lines', 28.682, 77.222],
  ['Seelampur', 28.669, 77.264],
  ['Ashok Vihar', 28.69, 77.177],
  ['Dilshad Garden', 28.683, 77.321],
  ['Old Delhi', 28.659, 77.228],
  ['Paharganj', 28.642, 77.213],
  ['Nizamuddin', 28.59, 77.246],
]

function labelMap(map: L.Map) {
  const layer = L.layerGroup().addTo(map)
  function draw() {
    layer.clearLayers()
    const occupied: L.Bounds[] = []
    const zoom = map.getZoom()
    for (const [name, lat, lon] of areas) {
      const point = map.latLngToContainerPoint([lat, lon])
      const capital = name === name.toUpperCase()
      const width = name.length * (capital ? 6 : 4) + 9
      const area = L.bounds(point.subtract([width, 13]), point.add([width, 13]))
      if (occupied.some((box) => box.intersects(area))) continue
      occupied.push(area)
      L.marker([lat, lon], {
        interactive: false,
        keyboard: false,
        zIndexOffset: -2000,
        icon: L.divIcon({
          className: 'map-label ' + (capital && zoom >= 11 ? 'capital' : 'district'),
          iconSize: [0, 0],
          html: `<span>${name}</span>`,
        }),
      }).addTo(layer)
    }
  }
  map.on('zoomend', draw)
  draw()
}

export function DirectoryMap({
  pins,
  landmark,
  onSelect,
  detail,
  simulation = false,
  field = false,
  hi = false,
  trip,
}: {
  pins: Mapped[]
  landmark: string
  onSelect: (site: Mapped) => void
  detail: boolean
  simulation?: boolean
  field?: boolean
  hi?: boolean
  trip?: { lat: number; lon: number }
}) {
  const el = useRef<HTMLDivElement>(null)
  const ref = useRef<L.Map | null>(null)
  const home = useRef(() => {})
  const choose = useRef(onSelect)
  choose.current = onSelect
  const [level, setLevel] = useState(11)
  const [failed, setFailed] = useState(false)
  const demos = pins.filter((site) => 'demo' in site).length
  useEffect(() => {
    const map = L.map(el.current!, {
      attributionControl: false,
      zoomControl: false,
      maxBounds: bounds,
      maxBoundsViscosity: 1,
      minZoom: 10,
      maxZoom: 15,
      zoomSnap: 0.25,
      zoomAnimation: false,
      markerZoomAnimation: false,
    }).setView([28.64, 77.19], 11)
    ref.current = map
    L.imageOverlay('/delhi-city.webp', bounds)
      .on('error', () => setFailed(true))
      .addTo(map)
    // Use the more detailed central Delhi image on close inspection.
    const inset = L.imageOverlay('/delhi.webp', [
      [28.459033, 77.124023],
      [28.690588, 77.387695],
    ])
    map.on('zoomend', () => {
      setLevel(map.getZoom())
      if (map.getZoom() >= 13) inset.addTo(map)
      else inset.remove()
    })
    labelMap(map)
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false })
      if (map.getSize().x) home.current()
    })
    observer.observe(el.current!)
    return () => {
      observer.disconnect()
      map.remove()
      ref.current = null
    }
  }, [])

  useEffect(() => {
    const map = ref.current!
    const markers = L.markerClusterGroup({
      animate: false,
      showCoverageOnHover: false,
      maxClusterRadius: 43,
      spiderfyDistanceMultiplier: 1.5,
      iconCreateFunction(cluster) {
        const count = cluster.getChildCount()
        const simulated = cluster
          .getAllChildMarkers()
          .filter((m) => m.options.icon?.options.className?.includes('demo-dot')).length
        const kind = simulated === count ? 'demo-only' : simulated ? 'mixed' : ''
        const diameter = count > 20 ? 46 : count >= 5 ? 39 : 33
        return L.divIcon({
          className: `directory-cluster ${kind}`,
          iconSize: [diameter, diameter],
          html: `<span aria-label="${field ? `${count} DUSIB records` : `${count - simulated} historical, ${simulated} demo`}">${count}</span>`,
        })
      },
    }).addTo(map)
    const extent = L.latLngBounds([])
    markers.addLayers(
      pins.map((site) => {
        const pos = L.latLng(site.lat, site.lon)
        extent.extend(pos)
        const area = field && 'quality' in site && site.quality === 'area'
        const title = `${simulation ? 'Simulation' : entryLabel(site)} · ${area ? (hi ? 'अनुमानित क्षेत्र · ' : 'Approximate area · ') : ''}${site.name}`
        const icon = L.divIcon({
          className: `directory-dot ${area ? 'area-pin' : ''} ${'demo' in site ? 'demo-dot' : ''} ${detail ? 'chosen' : ''}`,
          iconSize: [32, 32],
          html: '<i></i>',
        })
        const marker = L.marker(pos, { icon, title }).on('click', () => choose.current(site))
        if (detail && !simulation) {
          const content = document.createElement('strong')
          content.textContent = title
          marker.bindTooltip(content, {
            permanent: true,
            direction: 'top',
            offset: [0, -21],
            className: 'record-tip',
          })
        }
        return marker
      }),
    )
    const origin: L.LatLngTuple = trip ? [trip.lat, trip.lon] : locations[landmark]
    if (origin) extent.extend(origin)
    const line =
      trip && pins.length === 1
        ? L.polyline([origin, [pins[0].lat, pins[0].lon]], {
            color: '#c2481e',
            weight: 3,
            dashArray: '5 6',
            interactive: false,
          }).addTo(map)
        : null
    const start = origin
      ? L.marker(origin, {
          icon: L.divIcon({ className: 'origin', iconSize: [0, 0], html: '<i></i>' }),
          title: field ? (hi ? 'प्रस्थान' : 'Origin') : trip ? 'Simulated group origin' : landmark,
        }).addTo(map)
      : null
    home.current = () => {
      if (!map.getSize().x) return
      if (!pins.length) map.setView([28.64, 77.19], 11, { animate: false })
      else if (simulation)
        map.fitBounds(extent, {
          paddingTopLeft: [42, 42],
          paddingBottomRight: [82, 88],
          maxZoom: 13.5,
          animate: false,
        })
      else map.fitBounds(extent, { padding: [40, 62], maxZoom: 13.5, animate: false })
    }
    home.current()
    let frame = 0
    function clearOverlaps() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const root = map.getContainer()
        const markers = Array.from(
          root.querySelectorAll('.directory-dot i,.directory-cluster,.record-tip,.origin i'),
          (el) => el.getBoundingClientRect(),
        )
        const labels = Array.from(root.querySelectorAll<HTMLElement>('.map-label span'), (node) => ({
          node,
          rect: node.getBoundingClientRect(),
        }))
        for (const { node, rect } of labels) {
          const overlap = markers.some(
            (box) =>
              rect.left < box.right + 4 &&
              rect.right > box.left - 4 &&
              rect.top < box.bottom + 4 &&
              rect.bottom > box.top - 4,
          )
          node.style.visibility = overlap ? 'hidden' : 'visible'
        }
      })
    }
    clearOverlaps()
    map.on('moveend resize', clearOverlaps)
    markers.on('spiderfied unspiderfied', clearOverlaps)
    return () => {
      map.off('moveend resize', clearOverlaps)
      markers.off('spiderfied unspiderfied', clearOverlaps)
      cancelAnimationFrame(frame)
      markers.remove()
      start?.remove()
      line?.remove()
    }
  }, [pins, landmark, detail, simulation, trip, field, hi])

  return (
    <div className="city directory-city">
      <div ref={el} className="map" aria-label={hi ? 'दिल्ली के आश्रय' : 'Delhi shelter locations'} />
      <div className="map-tools">
        <button
          className="map-button"
          aria-label={hi ? 'सभी स्थान दिखाएँ' : 'Fit shelter locations'}
          onClick={() => home.current()}
        >
          <Maximize />
        </button>
        <div>
          <button
            className="map-button"
            disabled={level >= 15}
            aria-label={hi ? 'बड़ा करें' : 'Zoom in'}
            onClick={() => ref.current?.zoomIn()}
          >
            <Plus />
          </button>
          <button
            className="map-button"
            disabled={level <= 10}
            aria-label={hi ? 'छोटा करें' : 'Zoom out'}
            onClick={() => ref.current?.zoomOut()}
          >
            <Minus />
          </button>
        </div>
      </div>
      <div className="legend">
        {pins.length > demos && (
          <span>
            <i />
            {field
              ? `${pins.length} DUSIB · ${hi ? 'धूसर = अनुमानित क्षेत्र' : 'grey = area only'}`
              : `${pins.length - demos} historical`}
          </span>
        )}
        {demos > 0 && (
          <span className="demo-key">
            <i />
            {simulation ? 'Simulation' : `${demos} demo`}
          </span>
        )}
        {trip && (
          <span>
            <i className="landmark-key" />
            {hi ? 'प्रस्थान' : 'Origin'}
          </span>
        )}
        {landmark && (
          <span>
            <i className="landmark-key" />
            {landmark}
          </span>
        )}
      </div>
      {(failed || !pins.length) && (
        <p className="directory-map-message">
          {failed
            ? 'Map image unavailable. Browse the list instead.'
            : detail
              ? 'Location unavailable for this record.'
              : 'No map locations for this search.'}
        </p>
      )}
      <MapCredit />
    </div>
  )
}
