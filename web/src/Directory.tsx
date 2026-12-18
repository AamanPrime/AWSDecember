import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpDown,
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
  findRecords,
  locations,
  mapped,
  reportDate,
  type RecordSite,
  type Snapshot,
} from './directory'
import { DirectoryMap } from './DirectoryMap'
import './directory.css'

const notes = {
  missing: 'DUSIB did not supply coordinates. This record is list-only.',
  invalid: 'Coordinates were unusable. This record is list-only.',
  review: 'The location needs further review. This record is list-only.',
  reported: 'Approximate pin from the DUSIB profile. Location has not been field-verified.',
  reversed: 'DUSIB latitude and longitude were reversed. The corrected pin is approximate.',
}

export function DatasetSwitch({
  count,
  demoCount,
  directory,
  change,
}: {
  count?: number
  demoCount: number
  directory: boolean
  change: (value: boolean) => void
}) {
  return (
    <div className="datasets" role="group" aria-label="Shelter data">
      <button aria-pressed={!directory} onClick={() => change(false)}>
        Demo shelters <span>{demoCount}</span>
      </button>
      <button aria-pressed={directory} onClick={() => change(true)}>
        Delhi directory {count != null && <span>{count}</span>}
      </button>
    </div>
  )
}

function History({ site, data, back }: { site: RecordSite; data: Snapshot; back: () => void }) {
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
    <section className="record-detail">
      <button className="text-button row" onClick={back}>
        <ArrowLeft />
        All results
      </button>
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
    </section>
  )
}

export const Directory = memo(function Directory({
  data,
  demoCount,
  onExit,
}: {
  data: Snapshot
  demoCount: number
  onExit: () => void
}) {
  const [query, setQuery] = useState('')
  const [district, setDistrict] = useState('')
  const [near, setNear] = useState('')
  const [selection, setSelection] = useState<RecordSite>()
  const [mobileMap, setMobileMap] = useState(false)
  const [limit, setLimit] = useState(40)
  const scroll = useRef<HTMLDivElement>(null)
  const lastTop = useRef(0)
  const districts = useMemo(
    () => [...new Set(data.sites.flatMap((s) => (s.district ? [s.district] : [])))].sort(),
    [data],
  )
  const records = useMemo(() => findRecords(data.sites, query, district, near), [data, query, district, near])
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
  function open(site: RecordSite) {
    if (!selection) lastTop.current = scroll.current?.scrollTop || 0
    setSelection(site)
    setMobileMap(false)
  }
  return (
    <main className={`workspace directory ${mobileMap ? 'mobile-map' : ''}`}>
      <aside>
        <DatasetSwitch
          count={data.sites.length}
          demoCount={demoCount}
          directory
          change={(value) => {
            if (!value) onExit()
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
            <p>Historical records only · No live availability</p>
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
            <History site={selection} data={data} back={() => setSelection(undefined)} />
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
                  Night counts for {reportDate(data.dates[day])}
                  {near ? ' · Straight-line km' : ''}
                </p>
              )}
              {records.slice(0, limit).map((site) => {
                const night = site.nights[day]
                return (
                  <button key={site.code} className="record-card" onClick={() => open(site)}>
                    <div className="row between">
                      <span className="row">
                        <strong className="record-tag">NS {site.code}</strong>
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
