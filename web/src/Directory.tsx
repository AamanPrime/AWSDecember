import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowUpDown,
  ChartColumn,
  BedDouble,
  Building2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  List,
  Map as MapIcon,
  MapPin,
  Search,
  X,
} from 'lucide-react'
import {
  distanceKm,
  entryID,
  entryLabel,
  findRecords,
  locations,
  mapped,
  reportDate,
  separation,
  type DemoEntry,
  type Entry,
  type RecordSite,
  type Snapshot,
} from './directory'
import { age, distance, km, reason, type Need, type Shift, type Site } from './model'
import { DirectoryMap } from './DirectoryMap'
import './directory.css'

const notes = {
  area: 'Approximate area only.',
  missing: 'DUSIB did not supply coordinates. This record is list-only.',
  invalid: 'Coordinates were unusable. This record is list-only.',
  review: 'The location needs further review. This record is list-only.',
  reported: 'Approximate pin from the DUSIB profile. Location has not been field-verified.',
  reversed: 'DUSIB latitude and longitude were reversed. The corrected pin is approximate.',
}

export type Scope = 'demo' | 'all' | 'directory'

export function DatasetSwitch({
  count,
  demoCount,
  scope,
  change,
}: {
  count?: number
  demoCount: number
  scope: Scope
  change: (value: Scope) => void
}) {
  return (
    <div className="datasets" role="group" aria-label="Shelter data">
      <button aria-pressed={scope === 'demo'} onClick={() => change('demo')}>
        Demo shelters <span>{demoCount}</span>
      </button>
      <button aria-pressed={scope === 'all'} onClick={() => change('all')}>
        All {count != null && <span>{count + demoCount}</span>}
      </button>
      <button aria-pressed={scope === 'directory'} onClick={() => change('directory')}>
        Delhi directory {count != null && <span>{count}</span>}
      </button>
    </div>
  )
}

function History({ site, data }: { site: RecordSite; data: Snapshot }) {
  const max = Math.max(1, site.capacity || 0, ...site.nights.map((v) => v || 0))
  const updated = new Date(data.retrieved).toLocaleString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <>
      <div className="row between">
        <strong className="record-tag">NS {site.code}</strong>
        <span>{site.type}</span>
      </div>
      <h1>{site.name}</h1>
      <p>
        {site.district ? `${site.district} district` : 'District unknown'} ·{' '}
        {site.purpose || 'Purpose unknown'}
      </p>
      <p className="historical">Historical record only. Current availability is unknown.</p>
      <div className="row between">
        <h2>Night occupancy</h2>
        <span>{site.capacity ? `${site.capacity} listed places` : 'Capacity unknown'}</span>
      </div>
      <div className="history" aria-label="Reported overnight counts">
        {data.dates.map((day, i) => {
          const n = site.nights[i]
          const above = site.capacity != null && n != null && n > site.capacity
          return (
            <div className={`row ${above ? 'above' : ''}`} key={day}>
              <time dateTime={day}>{reportDate(day)}</time>
              <div>{n != null && <i style={{ width: `${(n / max) * 100}%` }} />}</div>
              <strong>{n ?? 'No report'}</strong>
            </div>
          )
        })}
      </div>
      <p className="quality row">
        <MapPin />
        {notes[site.quality]}
      </p>
      <a
        className="link"
        href={`${data.source}ns-detail.php?nsid=${Number(site.code)}`}
        target="_blank"
        rel="noreferrer"
      >
        DUSIB shelter profile <ExternalLink />
      </a>
      <p className="retrieved">Report retrieved {updated} IST</p>
    </>
  )
}

export const Directory = memo(function Directory({
  data,
  scope,
  change,
  shift,
  need,
  selectedID,
  select,
  offer,
  simulate,
  locked,
  alert,
}: {
  data: Snapshot
  scope: Scope
  change: (value: Scope) => void
  shift: Shift
  need: Need
  selectedID: string
  select: (id: string) => void
  offer: (site: Site) => void
  simulate?: (id: string) => void
  locked: boolean
  alert: ReactNode
}) {
  const [query, setQuery] = useState('')
  const [district, setDistrict] = useState('')
  const [near, setNear] = useState('')
  // Only geography is static. Always read inventory and eligibility from the latest poll.
  const [demos] = useState<DemoEntry[]>(() =>
    Object.values(shift.sites).map(({ id, name, area }) => ({
      demo: true,
      code: id,
      name,
      area,
      ...shift.demoLocations[id],
    })),
  )
  const origin = shift.origins[need.origin]
  const selection =
    (scope === 'all' && demos.find((d) => d.code === selectedID)) ||
    data.sites.find((s) => entryID(s) === selectedID)
  const chosen = selection && 'demo' in selection ? shift.sites[selection.code] : undefined
  const compatible = demos
    .filter((d) => !reason(shift.sites[d.code], need, shift))
    .sort((a, b) => distance(origin, shift.sites[a.code]) - distance(origin, shift.sites[b.code]))
  const closest = compatible[0]
  const order = compatible.map((s) => s.code).join('')
  const point = selection && mapped(selection) ? selection : undefined
  const nearby =
    point && !chosen ? compatible.sort((a, b) => separation(a, point) - separation(b, point)).slice(0, 2) : []
  const [mobileMap, setMobileMap] = useState(false)
  const [limit, setLimit] = useState(40)
  const scroll = useRef<HTMLDivElement>(null)
  const lastTop = useRef(0)
  const districts = useMemo(
    () => [...new Set(data.sites.flatMap((s) => (s.district ? [s.district] : [])))].sort(),
    [data],
  )
  const records = useMemo<Entry[]>(() => {
    const history = findRecords(data.sites, query, district, near)
    if (scope === 'directory' || district) return history
    const terms = query.trim().toLowerCase().split(/\s+/)
    const demo = demos.filter((d) => terms.every((t) => `demo ${d.name} ${d.area}`.toLowerCase().includes(t)))
    const rank = (site: DemoEntry) => (order.includes(site.code) ? order.indexOf(site.code) : order.length)
    demo.sort((a, b) => rank(a) - rank(b))
    const combined: Entry[] = [...demo, ...history]
    if (near) combined.sort((a, b) => distanceKm(a, near) - distanceKm(b, near))
    return combined
  }, [data, query, district, near, scope, demos, order])
  const pins = useMemo(() => (selection ? [selection] : records).filter(mapped), [selection, records])
  const day = useMemo(() => {
    let index = data.dates.length - 1
    while (index > 0 && !data.sites.some((s) => s.nights[index] != null)) index--
    return index
  }, [data])
  useEffect(() => {
    setLimit(40)
    lastTop.current = 0
    scroll.current?.scrollTo(0, 0)
  }, [records])
  useEffect(() => {
    scroll.current?.scrollTo(0, selection ? 0 : lastTop.current)
  }, [selection])
  function open(site: Entry) {
    if (!selection) lastTop.current = scroll.current?.scrollTop || 0
    select(entryID(site))
    setMobileMap(false)
  }
  function demoCard(entry: DemoEntry, fromPin = false) {
    const site = shift.sites[entry.code]
    const why = reason(site, need, shift)
    return (
      <button key={entry.code} className="record-card demo-record" onClick={() => open(entry)}>
        <div className="row between">
          <span className="row">
            <strong className="record-tag">Demo</strong>
            {site.area}
          </span>
          <span>
            <MapPin />
            {fromPin && point
              ? `${separation(entry, point).toFixed(1)} km from pin`
              : near
                ? `${distanceKm(entry, near).toFixed(1)} km`
                : km(origin, site)}
          </span>
        </div>
        <h3>{site.name}</h3>
        <div className="row">
          <BedDouble />
          {why || `${site.free} free · ${age(site, shift.now)}`}
          {!why && closest === entry && !near && !fromPin && <strong>Closest match</strong>}
          <ChevronRight />
        </div>
      </button>
    )
  }
  return (
    <main className={`workspace directory ${mobileMap ? 'mobile-map' : ''}`}>
      <aside>
        {alert}
        <DatasetSwitch
          count={data.sites.length}
          demoCount={demos.length}
          scope={scope}
          change={(value) => {
            if (value !== scope) {
              setDistrict('')
              change(value)
            }
          }}
        />
        {!selection && (
          <div className="finder">
            <div className="row between">
              <h1>Delhi shelters</h1>
              <a className="link" href={data.source} target="_blank" rel="noreferrer">
                DUSIB <ExternalLink />
              </a>
            </div>
            <p>
              {scope === 'all'
                ? 'Historical records and fictional demo shelters'
                : 'Historical records only · No live availability'}
            </p>
            <div className="record-search row">
              <Search />
              <input
                aria-label="Search Delhi shelters"
                placeholder="Area, shelter code or category"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button className="square" aria-label="Clear search" onClick={() => setQuery('')}>
                  <X />
                </button>
              )}
            </div>
            <div className="row record-controls">
              <label className="sort row">
                <Building2 />
                <span>{district || 'All districts'}</span>
                <ChevronDown />
                <select
                  aria-label="Filter by district"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                >
                  <option value="">All districts</option>
                  {districts.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </label>
              <label className="sort row">
                <ArrowUpDown />
                <span>{near ? `Near ${near}` : 'Nearest to…'}</span>
                <ChevronDown />
                <select
                  aria-label="Sort by distance from landmark"
                  value={near}
                  onChange={(e) => setNear(e.target.value)}
                >
                  <option value="">Shelter code</option>
                  {Object.keys(locations).map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}
        <div className="scroll list" ref={scroll}>
          {selection ? (
            <section className="record-detail">
              <button className="text-button row" onClick={() => select('')}>
                <ArrowLeft /> All results
              </button>
              {'demo' in selection && chosen ? (
                <div className="demo-record">
                  <strong className="record-tag">Demo · Fictional shelter</strong>
                  <h1>{chosen.name}</h1>
                  <p>
                    {chosen.area} · {km(origin, chosen)} from {origin.name}
                  </p>
                  <div className="demo-status">
                    <h2>
                      {chosen.free} free · {chosen.held} held
                    </h2>
                    <p>Checked: {age(chosen, shift.now)} · Simulated counts</p>
                    <p>
                      {chosen.family ? 'Families together' : 'No family space'} ·{' '}
                      {chosen.access ? 'Step-free' : 'Access unverified'}
                    </p>
                  </div>
                  <p>
                    {need.size} {need.size === 1 ? 'person' : 'people'}
                    {need.family && ' · Family'}
                    {need.access && ' · Step-free'}
                  </p>
                  {reason(chosen, need, shift) ? (
                    <strong>{reason(chosen, need, shift)}</strong>
                  ) : (
                    <button className="primary full" disabled={locked} onClick={() => offer(chosen)}>
                      Request space <ChevronRight />
                    </button>
                  )}
                  <button className="link" onClick={() => change('demo')}>
                    Edit group in finder
                  </button>
                </div>
              ) : (
                !('demo' in selection) && <History site={selection} data={data} />
              )}
              {point && simulate && (
                <div className="study-link">
                  <button className="secondary full" onClick={() => simulate(entryID(selection))}>
                    <ChartColumn /> Simulate a night here
                  </button>
                  <p>Uses map locations only. All groups, access features and places are fictional.</p>
                </div>
              )}
              {point && !chosen && (
                <div className="nearby-demo">
                  <h2>Nearby demo matches</h2>
                  <p>
                    For {need.size} from {origin.name}. Only fictional shelters accept demo requests.
                  </p>
                  {nearby.map((d) => demoCard(d, true))}
                  {!nearby.length && (
                    <button className="link" onClick={() => change('demo')}>
                      No matches · Review group in finder
                    </button>
                  )}
                </div>
              )}
            </section>
          ) : (
            <>
              <div className="directory-summary" aria-live="polite">
                <h2>
                  {records.length} {records.length === 1 ? 'record' : 'records'}
                </h2>
                <span>
                  {pins.length} mapped · {records.length - pins.length} list only
                </span>
              </div>
              {records.length > 0 && (
                <p className="report-label">
                  {scope === 'all' &&
                    (district
                      ? 'Districts cover historical records only. '
                      : `Demo matches for ${need.size} from ${origin.name}. `)}
                  DUSIB night counts for {reportDate(data.dates[day])}
                  {near ? ' · Straight-line km' : ''}
                </p>
              )}
              {records.slice(0, limit).map((site) => {
                if ('demo' in site) return demoCard(site)
                const night = site.nights[day]
                return (
                  <button key={site.code} className="record-card" onClick={() => open(site)}>
                    <div className="row between">
                      <span className="row">
                        <strong className="record-tag">{entryLabel(site)}</strong>
                        {site.district || 'District unknown'}
                      </span>
                      <span className="row">
                        {mapped(site) ? (
                          <>
                            <MapPin />
                            {near ? `${distanceKm(site, near).toFixed(1)} km` : 'Mapped'}
                          </>
                        ) : (
                          'List only'
                        )}
                      </span>
                    </div>
                    <h3>{site.name}</h3>
                    <div className="row">
                      <BedDouble />
                      {site.capacity ? `${site.capacity} places listed` : 'Capacity unknown'}
                      <span>·</span>
                      {night == null ? 'No night report' : `${night} overnight`}
                      <ChevronRight />
                    </div>
                  </button>
                )
              })}
              {limit < records.length && (
                <button className="secondary full" onClick={() => setLimit(limit + 40)}>
                  Show {Math.min(40, records.length - limit)} more records
                </button>
              )}
              {!records.length && (
                <div className="empty">
                  <Search />
                  <h3>No matching records</h3>
                  <button
                    className="secondary"
                    onClick={() => {
                      setDistrict('')
                      setQuery('')
                    }}
                  >
                    Clear search and district
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
      <DirectoryMap pins={pins} landmark={selection ? '' : near} onSelect={open} detail={!!selection} />
      {(mobileMap || pins.length > 0) && (
        <button className="mobile-switch" onClick={() => setMobileMap(!mobileMap)}>
          {mobileMap ? (
            <>
              <List />
              {selection ? 'Details' : 'List'}
            </>
          ) : (
            <>
              <MapIcon />
              Map
            </>
          )}
        </button>
      )}
    </main>
  )
})
