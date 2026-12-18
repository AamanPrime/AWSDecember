import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CircleCheck,
  CircleX,
  Clock3,
  ExternalLink,
  MoonStar,
  Play,
  RotateCcw,
  ShieldX,
  Users,
} from 'lucide-react'
import { ApiError, labels, replayStep, type ReplayFrame } from './model'
import type { Snapshot } from './directory'
import { MapCredit } from './CityMap'
import ShelterArt from './ShelterArt'
import './replay.css'

const upcoming = [
  'First request',
  'Second request',
  'Permission check',
  'First decision',
  'Competing decision',
  'Backup request',
  'Backup decision',
  'First arrival',
  'Second arrival',
]
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const stamp = (at: number) => clock.format(at * 1000)

function ScenarioMap({ frame }: { frame: ReplayFrame }) {
  const origin = frame.origin
  // Share the demo map's reference pixels. Keep the scale uniform at all widths.
  const position = ({ x, y }: { x: number; y: number }) => ({
    left: `calc(50% + ${(x - 570) / 4.2}cqh)`,
    top: `calc(50% + ${(y - 436) / 4.2}cqh)`,
  })
  return (
    <div className="night-map">
      <svg className="routes" aria-hidden="true" viewBox="360 226 420 420">
        <image href="/delhi.webp" x="-390" y="-590" width="2200" height="2200" />
        {Object.values(frame.sites).map((site) => {
          const group = Object.values(frame.cases).find((c) => c.site === site.id)
          return (
            <path
              key={site.id}
              d={`M${origin.x} ${origin.y} L${site.x} ${site.y}`}
              className={group?.state || ''}
              vectorEffect="non-scaling-stroke"
            />
          )
        })}
      </svg>
      <div className="replay-clock row between">
        <span className="row">
          <MoonStar />
          Simulated shift
        </span>
        <time>
          {stamp(frame.now)} <small>IST</small>
        </time>
      </div>
      <div className="start-point" style={position(origin)}>
        <i />
        <span>JLN Stadium</span>
      </div>
      {Object.values(frame.sites).map((site) => (
        <div className={`night-site site-${site.id}`} key={site.id} style={position(site)}>
          <i />
          <div>
            <strong>{site.name}</strong>
            <span>
              {site.free} free · {site.held} held
            </span>
          </div>
        </div>
      ))}
      <MapCredit />
    </div>
  )
}

function Evidence({ directory }: { directory: Snapshot }) {
  const day = directory.dates.indexOf('2026-12-17')
  const records = directory.sites.filter((s) => s.code === '128' || s.code === '129')
  if (day < 0 || records.length !== 2) return null
  return (
    <section className="evidence-strip">
      <div className="row between">
        <h3>Historical context</h3>
        <a href={directory.source} target="_blank" rel="noreferrer" className="link">
          DUSIB <ExternalLink />
        </a>
      </div>
      <p>
        On 17 Dec 2026, two Nehru Place shelters listed 50 places each. Their overnight counts were{' '}
        {records.map((s) => `${s.nights[day] ?? 'unknown'} (NS ${s.code})`).join(' and ')}. The replay uses
        fictional shelters.
      </p>
    </section>
  )
}

function Progress({ frame }: { frame: ReplayFrame }) {
  const step = frame.events.length
  return (
    <section className="replay-log replay-panel">
      <div className="row between">
        <h2>Event log</h2>
        <span>
          {step} of {frame.total}
        </span>
      </div>
      <div className="step-track" aria-hidden="true">
        {upcoming.map((label, i) => (
          <i key={label} className={i < step ? 'done' : ''} />
        ))}
      </div>
      <ol>
        {upcoming.map((label, i) => {
          const event = frame.events[i]
          const denied = event?.status === 403
          const conflict = event?.status === 409
          const Icon = denied ? ShieldX : conflict ? CircleX : Check
          return (
            <li
              key={label}
              className={!event ? 'upcoming' : denied || conflict ? 'blocked' : 'processed'}
              aria-current={step === i + 1 ? 'step' : undefined}
            >
              <span className="step-marker">{event ? <Icon /> : i + 1}</span>
              <div>
                <strong>{event?.title || label}</strong>
                {event && (
                  <p>
                    {event.id} · {event.role === 'volunteer' ? 'Volunteer' : frame.sites[event.site].name} ·{' '}
                    {event.action} <b>{event.status}</b>
                  </p>
                )}
              </div>
              {event && <time>{stamp(event.at)}</time>}
            </li>
          )
        })}
      </ol>
      <div className="log-caption">DynamoDB revision {frame.version} · Cedar authorization</div>
    </section>
  )
}

function eventExplanation(frame: ReplayFrame) {
  const latest = frame.events.at(-1)
  if (!latest) return 'Advance one event at a time. Your demo shift stays separate.'
  if (frame.events.length === frame.total) return 'Both caretakers verified arrival. No holds remain.'
  if (latest.status === 403) return 'Only the assigned caretaker can approve a request.'
  if (latest.status === 409) return 'The first hold stays intact. PN-002 needs a backup.'
  if (latest.action === 'ask') return 'Places stay free until a caretaker confirms the request.'
  if (latest.action === 'accept') return 'Three places are held for ten simulated minutes.'
  return 'The arrival code matched. The held places are now occupied.'
}

export default function Replay({ directory, offline }: { directory?: Snapshot; offline: boolean }) {
  const [frame, setFrame] = useState<ReplayFrame>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [initialRun] = useState(() => sessionStorage.getItem('midnightRun') || crypto.randomUUID())
  const run = useRef(initialRun)
  const pending = useRef(false)
  const retry = useRef<{ id: string; step: number } | null>(null)
  async function advance(step: number, id = run.current) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    retry.current = { id, step }
    try {
      const next = await replayStep(id, step)
      sessionStorage.setItem('midnightRun', id)
      run.current = id
      retry.current = null
      setFrame(next)
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : 'Could not verify the event. Retry to resume the saved replay.',
      )
    } finally {
      setBusy(false)
      pending.current = false
    }
  }
  useEffect(() => {
    void advance(0)
  }, [])
  const step = frame?.events.length || 0
  const complete = !!frame && step === frame.total
  const latest = frame?.events.at(-1)
  return (
    <main className="replay">
      <div className="replay-inner">
        <div className="replay-head row between">
          <div>
            <h1>Midnight Replay</h1>
            <p>Two families need three places each. Garden Hall has three left.</p>
          </div>
          <div className="row replay-controls">
            <button
              className="secondary"
              disabled={busy || offline || (!step && !error)}
              onClick={() => advance(0, crypto.randomUUID())}
            >
              <RotateCcw />
              Restart
            </button>
            {(!complete || error) && (
              <button
                className="primary"
                disabled={busy || offline || (!frame && !error)}
                onClick={() =>
                  retry.current ? advance(retry.current.step, retry.current.id) : advance(step + 1)
                }
              >
                {error ? 'Retry' : step ? 'Next event' : 'Start replay'}
                {step ? <ArrowRight /> : <Play />}
              </button>
            )}
          </div>
        </div>
        {(offline || error) && (
          <div className="error" role="alert">
            {offline ? 'Connection lost. Reconnect or reload to verify the replay.' : error}
          </div>
        )}
        {!frame && !error && <p role="status">Opening a separate simulation…</p>}
        {frame && (
          <div className="replay-layout">
            <div className="replay-left">
              <section className="replay-panel">
                <ScenarioMap frame={frame} />
                <div
                  className={`event-focus row ${latest && latest.status !== 200 ? 'warning' : ''}`}
                  aria-live="polite"
                >
                  {latest?.status === 403 ? (
                    <ShieldX />
                  ) : latest?.status === 409 ? (
                    <CircleX />
                  ) : latest ? (
                    <CircleCheck />
                  ) : (
                    <Clock3 />
                  )}
                  <div>
                    <strong>
                      {complete ? 'Both families received · 6 people' : latest?.title || 'Ready to begin'}
                    </strong>
                    <p>{eventExplanation(frame)}</p>
                  </div>
                </div>
              </section>
              <section className="replay-panel families">
                <h2>Simulated requests</h2>
                {['PN-001', 'PN-002'].map((id, i) => {
                  const item = frame.cases[id]
                  return (
                    <div className="row" key={id}>
                      {item ? (
                        <ShelterArt id={item.site} />
                      ) : (
                        <span className="no-site">
                          <Users />
                        </span>
                      )}
                      <div>
                        <strong>Family {i + 1} · 3 people</strong>
                        <p>{item ? `${id} · ${frame.sites[item.site].name}` : 'Awaiting request'}</p>
                      </div>
                      <span className={`badge ${item?.state || ''}`}>
                        {item ? labels[item.state] : 'Not started'}
                      </span>
                    </div>
                  )
                })}
              </section>
              {directory && <Evidence directory={directory} />}
            </div>
            <Progress frame={frame} />
          </div>
        )}
      </div>
    </main>
  )
}
