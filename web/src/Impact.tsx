import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ChartColumn, Download, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { mapped, type DemoEntry, type Snapshot } from './directory'
import { DirectoryMap } from './DirectoryMap'
import type { Site } from './model'
import { hourLabel, percent, runNight, summarize, type Match, type Night, type Scenario } from './night'
import './impact.css'

function defaults(area: string): Scenario {
  return { area, groups: area === 'city' ? 600 : 40, capacity: 18, access: 35, seed: 42, closed: '' }
}
function name(id: string, sites: Record<string, Site>) {
  return sites[id]?.name || id.replace(/^NS/, 'NS ')
}
const fmt = (n: number) => n.toLocaleString('en-IN')
const km = (m: number) => `${(m / 1000).toFixed(2)} km`

function download(night: Night) {
  const data = {
    description:
      'Panaah simulation v1 · Fictional proposals only · Hour 0 starts at 19:00 IST. Distances in metres.',
    ...night,
    totals: summarize(night),
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `panaah-simulation-${night.scenario.area}-${night.scenario.seed}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type Props = {
  focus: string
  directory?: Snapshot
  sites: Record<string, Site>
  inspect: (id: string) => void
}
export default function Impact({ focus, directory, sites, inspect }: Props) {
  const initial = focus ? (Object.hasOwn(sites, focus) ? 'demo' : focus) : 'city'
  const [cfg, setCfg] = useState(() => defaults(initial))
  const [night, setNight] = useState<Night>()
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const results = useRef<HTMLDivElement>(null)
  const pins = useMemo(() => directory?.sites.filter(mapped) || [], [directory])
  const local = cfg.area !== 'city' && cfg.area !== 'demo'
  const candidates =
    cfg.area === 'demo' ? Object.keys(sites) : local ? [cfg.area] : pins.map((s) => 'NS' + s.code)
  function edit(next: Scenario) {
    seq.current++
    setCfg(next)
    setNight(undefined)
    setError('')
    setBusy(false)
  }
  async function run(settings: Scenario, scroll = true) {
    const index = ++seq.current
    setError('')
    setBusy(true)
    setNight(undefined)
    try {
      const result = await runNight(settings)
      if (index !== seq.current) return
      setNight(result)
      if (scroll) {
        setExpanded(false)
        requestAnimationFrame(() => {
          results.current?.focus({ preventScroll: true })
          results.current?.scrollIntoView({ block: 'start' })
        })
      }
    } catch (err) {
      if (index === seq.current) setError(err instanceof Error ? err.message : 'Could not run simulation.')
    } finally {
      if (index === seq.current) setBusy(false)
    }
  }
  useEffect(() => {
    void run(defaults(initial), false)
    return () => {
      seq.current++
    }
  }, [initial])
  return (
    <main className="impact scroll">
      <div className="impact-inner">
        {focus && (
          <button className="link" onClick={() => inspect(focus)}>
            <ArrowLeft /> Back to {name(focus, sites)}
          </button>
        )}
        <div className="row between wrap impact-title">
          <div>
            <h1>Winter night simulation</h1>
            <p>19:00–05:00 IST · Compare the same arrivals under two allocation strategies.</p>
          </div>
          <span>Simulation only · No admissions</span>
        </div>
        <div className="impact-grid">
          <form
            className="plan-card settings"
            onSubmit={(e) => {
              e.preventDefault()
              void run(cfg)
            }}
          >
            <button
              type="button"
              className="settings-toggle row between"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <SlidersHorizontal /> {expanded ? 'Hide settings' : 'Edit scenario'}
              <span>
                {cfg.groups || 0} groups · {cfg.capacity || 0} places/site
              </span>
            </button>
            <div className="settings-fields">
              <div className="row between">
                <h2 className="row">
                  <SlidersHorizontal /> Scenario
                </h2>
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    const preset = defaults(initial)
                    edit(preset)
                    void run(preset)
                  }}
                >
                  <RotateCcw /> Reset
                </button>
              </div>
              <label>
                Study area
                <select
                  value={cfg.area}
                  onChange={(e) => {
                    const area = e.target.value
                    edit({ ...cfg, area, groups: defaults(area).groups, closed: '' })
                  }}
                >
                  <option value="city">Delhi · All mapped records</option>
                  <option value="demo">10 demo shelters</option>
                  {local && !pins.length && <option value={cfg.area}>Around {name(cfg.area, sites)}</option>}
                  <optgroup label="10 closest locations including this pin">
                    {pins.map((p) => (
                      <option key={p.code} value={'NS' + p.code}>
                        Around NS {p.code} · {p.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
              <div className="settings-pair">
                <label>
                  Groups
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    required
                    value={cfg.groups || ''}
                    onChange={(e) => edit({ ...cfg, groups: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Places per site
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={cfg.capacity || ''}
                    onChange={(e) => edit({ ...cfg, capacity: Number(e.target.value) })}
                  />
                </label>
              </div>
              <label>
                <span className="row between">
                  Step-free probability <strong>{cfg.access}%</strong>
                </span>
                <input
                  type="range"
                  aria-label="Step-free probability"
                  min={0}
                  max={100}
                  step={5}
                  value={cfg.access}
                  onChange={(e) => edit({ ...cfg, access: Number(e.target.value) })}
                />
              </label>
              <label>
                Close one site
                <select value={cfg.closed} onChange={(e) => edit({ ...cfg, closed: e.target.value })}>
                  <option value="">Keep all open</option>
                  {candidates.map((id) => (
                    <option key={id} value={id}>
                      {name(id, sites)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Random seed
                <input
                  type="number"
                  min={1}
                  max={999999}
                  required
                  value={cfg.seed || ''}
                  onChange={(e) => edit({ ...cfg, seed: Number(e.target.value) })}
                />
              </label>
              <button className="primary full" disabled={busy}>
                {busy ? 'Simulating…' : 'Run simulation'} <ArrowRight />
              </button>
              <p>
                Only geography comes from {cfg.area === 'demo' ? 'the demo map' : 'mapped DUSIB records'}.
                Capacity, access and demand are fictional. Your shift stays unchanged.
              </p>
              <details>
                <summary>How this works</summary>
                <p>
                  Groups arrive over ten hours in local batches of up to ten. Each group has 1–9 people and a
                  65% chance of needing family space. Each site has a 75% chance of family space and a 60%
                  chance of step-free access.
                </p>
                <p>
                  Each batch starts around one random pin and considers the ten sites closest to that pin,
                  including any closed sites. Nearest-first takes compatible places in order. Joint planning
                  maximizes people, then groups, then minimizes person-distance within each batch.
                </p>
                <p>
                  Each strategy keeps its own remaining stock. Proposals consume places until morning. Later
                  groups can lose out. The seed repeats the same arrivals when you change capacity or close a
                  site.
                </p>
              </details>
            </div>
          </form>
          <div ref={results} tabIndex={-1} className="impact-results" aria-busy={busy}>
            {error ? (
              <div className="plan-card" role="alert">
                {error}{' '}
                <button className="link" onClick={() => run(cfg)}>
                  Try again
                </button>
              </div>
            ) : night ? (
              <Dashboard night={night} sites={sites} focus={focus} />
            ) : (
              <div className="plan-card empty" role="status">
                <ChartColumn />
                <h2>{busy ? 'Comparing both strategies…' : 'Settings changed'}</h2>
                {!busy && <p>Run the simulation to compare these settings.</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}

function Dashboard({ night, sites, focus }: Pick<Props, 'sites' | 'focus'> & { night: Night }) {
  const totals = useMemo(() => summarize(night), [night])
  const { nearest, joint, people, places, hours } = totals
  const delta = joint.people - nearest.people
  const [hour, setHour] = useState<number | null>(null)
  const [filter, setFilter] = useState('all')
  const [limit, setLimit] = useState(10)
  const [id, setId] = useState(
    night.scenario.closed ||
      (night.sites[night.scenario.area]
        ? night.scenario.area
        : Object.hasOwn(night.sites, focus)
          ? focus
          : Object.keys(night.sites)[0]),
  )
  const [trip, setTrip] = useState<number>()
  const detail = useRef<HTMLElement>(null)
  const site = night.sites[id]
  const label = name(id, sites)
  const pins = useMemo<DemoEntry[]>(
    () => [
      {
        demo: true,
        code: id,
        name: label,
        area: '',
        lat: site.lat,
        lon: site.lon,
      },
    ],
    [id, label, site],
  )
  const use = totals.sites[id]
  const metrics = [
    ['People matched', (s: typeof joint) => `${fmt(s.people)} / ${fmt(people)}`],
    ['Unmet demand', (s: typeof joint) => fmt(people - s.people)],
    ['Groups matched', (s: typeof joint) => `${fmt(s.groups)} / ${fmt(night.rows.length)}`],
    ['Places used', (s: typeof joint) => percent(s.people, places)],
    ['Step-free needs¹', (s: typeof joint) => `${fmt(s.stepFree)} / ${fmt(totals.stepFree)}`],
    ['Family needs¹', (s: typeof joint) => `${fmt(s.family)} / ${fmt(totals.family)}`],
    ['Mean trip²', (s: typeof joint) => (s.people ? km(s.personMetres / s.people) : '—')],
    ['Longest trip', (s: typeof joint) => (s.people ? km(s.longest) : '—')],
  ] as const
  const rows = night.rows
    .map((row, i) => ({ ...row, number: i + 1 }))
    .filter((r) => {
      if (hour !== null && r.hour !== hour) return false
      switch (filter) {
        case 'lost':
          return r.nearest.site && !r.joint.site
        case 'gained':
          return !r.nearest.site && r.joint.site
        case 'unmatched':
          return !r.joint.site
        case 'longer':
          return r.nearest.site && r.joint.site && (r.joint.m || 0) > (r.nearest.m || 0)
        case 'site':
          return r.nearest.site === id || r.joint.site === id
        default:
          return true
      }
    })
  function destination(m: Match, number: number) {
    if (!m.site)
      return <span>{m.reason === 'COMPETING_DEMAND' ? 'Competing demand' : 'No eligible site'}</span>
    return (
      <button
        className="link"
        onClick={() => {
          setId(m.site!)
          setTrip(number)
          detail.current?.focus({ preventScroll: true })
          detail.current?.scrollIntoView({ block: 'start' })
        }}
      >
        {name(m.site, sites)}
        <small>{km(m.m || 0)}</small>
      </button>
    )
  }
  return (
    <>
      <section className="impact-hero">
        <div className="row between wrap">
          <span>
            {fmt(people)} people · {Object.keys(night.sites).length} sites · {fmt(places)} places
          </span>
          <button className="row" onClick={() => download(night)}>
            <Download /> Export JSON
          </button>
        </div>
        <h2 aria-live="polite">
          {delta === 0
            ? 'Same number of people matched'
            : `${fmt(Math.abs(delta))} ${delta > 0 ? 'more' : 'fewer'} ${Math.abs(delta) === 1 ? 'person' : 'people'} matched`}
        </h2>
        {(
          [
            ['Nearest-first', nearest],
            ['Joint planning', joint],
          ] as const
        ).map(([title, result]) => (
          <div className="impact-bar" key={title}>
            <span>{title}</span>
            <div>
              <i style={{ width: percent(result.people, people) }} />
            </div>
            <strong>{percent(result.people, people)}</strong>
          </div>
        ))}
        <p>
          With joint planning, {totals.gained} groups gained a match, {totals.lost} lost one and{' '}
          {totals.longer} had a longer trip.
        </p>
        <p>
          Fictional demand and capacity ·{' '}
          {night.scenario.area === 'city'
            ? 'Delhi geography'
            : night.scenario.area === 'demo'
              ? 'Demo geography'
              : `Around ${name(night.scenario.area, sites)}`}{' '}
          · Seed {night.scenario.seed}
        </p>
      </section>
      <section className="plan-card">
        <h2>Night totals</h2>
        <table>
          <thead>
            <tr>
              <th>Measure</th>
              <th>Nearest-first</th>
              <th>Joint planning</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(([title, value]) => (
              <tr key={title}>
                <th scope="row">{title}</th>
                <td>{value(nearest)}</td>
                <td>{value(joint)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          ¹ People in groups with this need. Categories can overlap. ² Straight-line distance per matched
          person. The two strategies may match different groups.
        </p>
      </section>
      <section className="plan-card">
        <div className="row between wrap">
          <h2>Hourly coverage</h2>
          <button
            className="link"
            onClick={() => {
              setHour(null)
              setLimit(10)
            }}
          >
            All hours
          </button>
        </div>
        <div className="hour-key row">
          <span>Nearest-first</span>
          <span>Joint planning</span>
        </div>
        <div className="hour-chart" aria-label="Share of arriving people matched by hour">
          {hours.map((h, i) => (
            <button
              key={i}
              aria-pressed={hour === i}
              aria-label={`${hourLabel(i)} · ${h.demand} people, nearest ${h.nearest}, joint ${h.joint}`}
              onClick={() => {
                setHour(hour === i ? null : i)
                setLimit(10)
              }}
            >
              <span>
                <i style={{ height: percent(h.nearest, h.demand) }} />
                <i style={{ height: percent(h.joint, h.demand) }} />
              </span>
              {hourLabel(i).slice(0, 2)}
            </button>
          ))}
        </div>
        <p aria-live="polite">
          {hour === null
            ? 'Choose an hour (IST) to see its arrivals and filter the group comparison.'
            : `${hourLabel(hour)} IST · ${hours[hour].demand} people · ${hours[hour].nearest} matched nearest-first · ${hours[hour].joint} matched jointly`}
        </p>
      </section>
      <section className="plan-card site-study" ref={detail} tabIndex={-1}>
        <div className="row between wrap">
          <h2>Site utilization</h2>
          <a
            className="link"
            href={`?view=all&shelter=${encodeURIComponent(id)}`}
            target="_blank"
            rel="noreferrer"
          >
            Open {id.startsWith('NS') ? 'historical record' : 'demo shelter'} <ArrowRight />
          </a>
        </div>
        <select
          aria-label="Inspect simulated site"
          value={id}
          onChange={(e) => {
            setTrip(undefined)
            setId(e.target.value)
          }}
        >
          {Object.keys(night.sites).map((key) => (
            <option key={key} value={key}>
              {name(key, sites)} ·{' '}
              {night.sites[key].capacity
                ? `${totals.sites[key].joint} / ${night.sites[key].capacity} jointly`
                : 'Closed'}
            </option>
          ))}
        </select>
        <p>
          Fictional site · {site.family ? 'Family space' : 'No family space'} ·{' '}
          {site.access ? 'Step-free' : 'No step-free access'}
        </p>
        <DirectoryMap
          simulation
          pins={pins}
          detail
          landmark=""
          onSelect={() => setFilter('site')}
          trip={trip ? night.rows[trip - 1] : undefined}
        />
        {trip && (
          <p>
            Group #{trip} · Simulated straight-line trip{' '}
            <button className="link" onClick={() => setTrip(undefined)}>
              Clear trip
            </button>
          </p>
        )}
        <table>
          <thead>
            <tr>
              <th>Full night</th>
              <th>Nearest-first</th>
              <th>Joint planning</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Used / places</th>
              <td>
                {use.nearest} / {site.capacity}
              </td>
              <td>
                {use.joint} / {site.capacity}
              </td>
            </tr>
            <tr>
              <th scope="row">Utilization</th>
              <td>{percent(use.nearest, site.capacity)}</td>
              <td>{percent(use.joint, site.capacity)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section className="plan-card group-study">
        <h2>Group comparison</h2>
        <div className="row wrap">
          <select
            value={filter}
            aria-label="Filter outcomes"
            onChange={(e) => {
              setFilter(e.target.value)
              setLimit(10)
            }}
          >
            <option value="all">All outcomes</option>
            <option value="site">Matched at {name(id, sites)}</option>
            <option value="gained">Gained a match</option>
            <option value="lost">Lost a match</option>
            <option value="longer">Longer trip</option>
            <option value="unmatched">Unmatched jointly</option>
          </select>
          <p>
            {rows.length} groups · {hour === null ? 'All hours' : `${hourLabel(hour)} IST`}
          </p>
        </div>
        <p>Select a destination to see the simulated trip and site utilization.</p>
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>Nearest-first</th>
              <th>Joint planning</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((row) => (
              <tr key={row.number}>
                <th scope="row">
                  #{row.number} · {row.size} {row.size === 1 ? 'person' : 'people'}
                  <small>
                    {hourLabel(row.hour)}
                    {row.family && ' · Family'}
                    {row.access && ' · Step-free'}
                  </small>
                </th>
                <td>{destination(row.nearest, row.number)}</td>
                <td>{destination(row.joint, row.number)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>No groups match these filters.</p>}
        {limit < rows.length && (
          <button className="secondary full" onClick={() => setLimit(limit + 20)}>
            Show more groups
          </button>
        )}
      </section>
    </>
  )
}
