import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChartNoAxesColumn,
  ChevronRight,
  Clock3,
  Info,
  ListPlus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  UsersRound,
} from 'lucide-react'
import Dialog from './Dialog'
import ShelterArt from './ShelterArt'
import {
  age,
  ApiError,
  compareGroups,
  type Case,
  type Command,
  type Comparison,
  type GroupDraft,
  type Need,
  type Placement,
  type Shift,
} from './model'
import './planner.css'

type Props = {
  shift: Shift
  groups: GroupDraft[]
  setGroups: (groups: GroupDraft[]) => void
  need: Need
  offline: boolean
  locked: boolean
  waiting?: Case
  error: ReactNode
  onBack: () => void
  onRequest: (id: string) => void
  onSend: (cmd: Command, id: string) => void
  onRefresh: () => void
  onClearError: () => void
  onReset: () => void
}

const exclusions: Record<string, string> = {
  NO_CARETAKER: 'No approved caretaker',
  FAMILY_REQUIRED: 'Cannot accommodate a family',
  ACCESS_UNVERIFIED: 'Step-free access unverified',
  STALE_CHECK: 'Availability needs an update',
  TOO_SMALL: 'Too few places',
  PENDING_BUDGET: 'Places needed for pending requests',
}
const reasons = {
  NO_ELIGIBLE_SITE: 'No shelter currently fits this group.',
  COMPETING_DEMAND: 'Other groups need the same places.',
  LIMIT_UNASSIGNED: 'The time limit left this match unresolved.',
}
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
const metres = (n: number) => `${n.toLocaleString('en-US')} m`
const requirements = (n: Need) =>
  [people(n.size), n.family && 'Family', n.access && 'Step-free'].filter(Boolean).join(' · ')
const draft = (n: Need): GroupDraft => ({
  draftId: crypto.randomUUID(),
  origin: n.origin,
  size: n.size,
  family: n.family,
  access: n.access,
})

function Destination({ item, shift }: { item: Placement; shift: Shift }) {
  if (item.site === null)
    return (
      <div className="plan-missing">
        <strong>Unassigned</strong>
        <p>{reasons[item.reason]}</p>
      </div>
    )
  const site = shift.sites[item.site]
  return (
    <div className="row plan-destination">
      <ShelterArt id={site.id} />
      <div>
        <strong>{site.name}</strong>
        <p>
          {metres(item.m)} · {age(site, shift.now)}
        </p>
      </div>
    </div>
  )
}

function Tradeoffs({ plan }: { plan: Comparison }) {
  const displaced = plan.rows.flatMap(({ nearest, joint }, i) =>
    nearest.site !== null && joint.site === null ? [i + 1] : [],
  )
  if (!displaced.length) return null
  return (
    <p className="plan-warning">
      {displaced.length === 1
        ? `Group ${displaced[0]} loses its`
        : `Groups ${displaced.join(', ')} lose their`}{' '}
      nearest-first match. Review follow-up before sending.
    </p>
  )
}

function PlanResults({
  plan,
  previous,
  groups,
  shift,
  disabled,
  review,
}: {
  plan: Comparison
  previous?: Comparison
  groups: GroupDraft[]
  shift: Shift
  disabled: boolean
  review: (index: number) => void
}) {
  const total = groups.reduce((sum, g) => sum + g.size, 0)
  const exact = plan.status === 'OPTIMAL'
  return (
    <>
      <div className="plan-totals">
        {(['nearest', 'joint'] as const).map((key) => {
          const { people, groups: matched } = plan[key]
          const longest = Math.max(
            ...plan.rows.map((row) => {
              const placement = row[key]
              return placement.site === null ? 0 : placement.m
            }),
          )
          return (
            <div key={key} className={'plan-total ' + key}>
              <h3>{key === 'nearest' ? 'Nearest first' : exact ? 'Joint plan' : 'Approximate plan'}</h3>
              <strong>
                {people}{' '}
                <span>
                  / {total} {total === 1 ? 'person' : 'people'}
                </span>
              </strong>
              <div className="plan-bar">
                <div style={{ width: `${(100 * people) / total}%` }} />
              </div>
              <p>
                {matched} of {groups.length} {groups.length === 1 ? 'group' : 'groups'} matched
              </p>
              {matched > 0 && <p>Longest trip: {metres(longest)}</p>}
            </div>
          )
        })}
      </div>
      <Tradeoffs plan={plan} />
      {!exact && (
        <p className="plan-warning">
          Time limit reached. These suggestions are approximate. Compare again before sending.
        </p>
      )}
      {Object.entries(plan.excessPending).map(([id, count]) => (
        <p className="plan-warning" key={id}>
          {shift.sites[id].name}: pending requests exceed free places by {count}.
        </p>
      ))}
      {plan.rows.map(({ draftId, nearest, joint, excluded }, i) => {
        const group = groups[i]
        const old = previous?.rows.find((r) => r.draftId === draftId)?.joint
        const difference = joint.site !== null && nearest.site !== null ? joint.m - nearest.m : 0
        const others =
          nearest.site && joint.site !== nearest.site
            ? plan.rows.flatMap((r, k) => (r.joint.site === nearest.site ? [k + 1] : []))
            : []
        return (
          <article className="plan-match" key={draftId} aria-label={`Group ${i + 1} comparison`}>
            <div className="row between wrap">
              <div>
                <h3>
                  Group {i + 1} · {shift.origins[group.origin].name}
                </h3>
                <p>{requirements(group)}</p>
              </div>
              {exact && joint.site !== null && joint.advice && shift.adviceMode === 'send' && (
                <button
                  className="link"
                  aria-label={`Review group ${i + 1}`}
                  disabled={disabled}
                  onClick={() => review(i)}
                >
                  Review <ChevronRight />
                </button>
              )}
            </div>
            <div className="plan-pair">
              <div>
                <span>Nearest first</span>
                <Destination item={nearest} shift={shift} />
              </div>
              <div>
                <span>{exact ? 'Joint plan' : 'Approximate plan'}</span>
                <Destination item={joint} shift={shift} />
              </div>
            </div>
            {old && old.site !== joint.site && (
              <p className="plan-change">
                Replanned: {old.site ? shift.sites[old.site].name : 'Unassigned'} →{' '}
                {joint.site ? shift.sites[joint.site].name : 'Unassigned'}
              </p>
            )}
            {difference !== 0 && (
              <p className="plan-change">
                {metres(Math.abs(difference))} {difference > 0 ? 'farther' : 'closer'} than the nearest-first
                choice.
                {others.length > 0 &&
                  nearest.site &&
                  ` ${shift.sites[nearest.site].name} can take ${others.length === 1 ? 'group' : 'groups'} ${others.join(', ')} instead.`}
              </p>
            )}
            {joint.site !== null && nearest.site === null && (
              <p className="plan-change">Planning together finds space for {people(group.size)} here.</p>
            )}
            {joint.site === null && (
              <p className="plan-warning">
                Keep the group together. Recheck availability or arrange follow-up.
              </p>
            )}
            <div className="row between wrap plan-details">
              {Object.keys(excluded).length > 0 && (
                <details>
                  <summary>
                    Why {Object.keys(excluded).length}{' '}
                    {Object.keys(excluded).length === 1 ? 'shelter was' : 'shelters were'} excluded
                  </summary>
                  {Object.entries(excluded).map(([id, why]) => (
                    <p key={id}>
                      {shift.sites[id].name} · {exclusions[why]}
                    </p>
                  ))}
                </details>
              )}
              {joint.site === null && shift.adviceMode === 'send' && exact && (
                <button className="link" disabled={disabled} onClick={() => review(i)}>
                  Review follow-up
                </button>
              )}
            </div>
          </article>
        )
      })}
    </>
  )
}

export default function Planner({
  shift,
  groups,
  setGroups,
  need,
  offline,
  locked,
  error,
  waiting,
  onBack,
  onRequest,
  onSend,
  onRefresh,
  onClearError,
  onReset,
}: Props) {
  const [editing, edit] = useState<GroupDraft>()
  const [replace, setReplace] = useState(false)
  const [plan, setPlan] = useState<Comparison>()
  const [previous, setPrevious] = useState<Comparison>()
  const [review, setReview] = useState<number>()
  const [loading, setLoading] = useState(false)
  const [issue, setIssue] = useState('')
  const [invalid, invalidate] = useState(false)
  const [remaining, setRemaining] = useState(0)
  const seq = useRef(0)
  const expiry = useRef(0)
  const results = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLElement>(null)
  const editorIndex = groups.findIndex((g) => g.draftId === editing?.draftId)
  const row = review === undefined ? undefined : plan?.rows[review]
  const expired = !!plan && (remaining <= 0 || shift.now >= plan.deadline)
  const changed = !!plan && shift.version !== plan.shiftVersion
  const stale = invalid || changed || expired || offline
  const canCompare = !!groups.length && !locked && !loading && !waiting
  const hasError = !!error

  useEffect(() => {
    setLoading(false)
    if (offline) invalidate(true)
    if (shift.adviceMode !== 'send') setReview(undefined)
    // Ignore in-flight comparisons after a revision, mode or connectivity change.
    return () => {
      seq.current++
    }
  }, [offline, shift.version, shift.adviceMode])
  useEffect(() => {
    if (!plan) return
    const timer = window.setInterval(
      () => setRemaining(Math.max(0, Math.ceil((expiry.current - Date.now()) / 1000))),
      500,
    )
    return () => clearInterval(timer)
  }, [plan])
  useEffect(() => {
    if (hasError) top.current?.scrollTo(0, 0)
  }, [hasError])
  function update(items: GroupDraft[]) {
    seq.current++
    setGroups(items)
    setPlan(undefined)
    setPrevious(undefined)
    setIssue('')
    setLoading(false)
    edit(undefined)
  }
  function example() {
    setReplace(false)
    update(
      [3, 8, 9].map((size, i) =>
        draft({ origin: i === 0 ? 'ina' : 'aiims', size, family: true, access: true }),
      ),
    )
  }
  async function compare() {
    if (!canCompare) return
    onClearError()
    setReview(undefined)
    setLoading(true)
    setIssue('')
    const index = ++seq.current
    const started = Date.now()
    try {
      const data = await compareGroups(shift.version, groups)
      if (index !== seq.current) return
      // Count network time against the server's review window.
      expiry.current = started + 1000 * (data.deadline - data.issuedAt)
      setRemaining(Math.ceil((expiry.current - Date.now()) / 1000))
      setPrevious(plan)
      setPlan(data)
      invalidate(false)
      results.current?.focus({ preventScroll: true })
      if (results.current && top.current)
        top.current.scrollTop = window.matchMedia('(max-width: 900px)').matches
          ? results.current.offsetTop - 16
          : 0
    } catch (e) {
      if (index !== seq.current) return
      invalidate(true)
      setIssue(e instanceof ApiError ? e.message : 'Comparison interrupted. Your groups are still here.')
      if (e instanceof ApiError && e.status === 409) onRefresh()
    } finally {
      if (index === seq.current) setLoading(false)
    }
  }
  function send() {
    if (
      review === undefined ||
      !row ||
      plan?.status !== 'OPTIMAL' ||
      shift.adviceMode !== 'send' ||
      stale ||
      locked ||
      Date.now() >= expiry.current
    )
      return
    const { draftId, ...n } = groups[review]
    const { joint } = row
    if (joint.site !== null && !joint.advice) return
    const cmd =
      joint.site === null
        ? { action: 'help', ...n }
        : { action: 'askSuggested', ...n, site: joint.site, advice: joint.advice }
    setReview(undefined)
    invalidate(true)
    onSend(cmd, draftId)
  }
  const compareLabel = loading ? 'Comparing…' : issue ? 'Retry comparison' : plan ? 'Replan' : 'Compare plans'
  const warning = offline
    ? 'Offline. Reconnect to compare again.'
    : expired
      ? 'Comparison expired. Replan before sending.'
      : 'Availability changed. Replan before sending.'
  return (
    <main className="planner scroll" ref={top}>
      <div className="planner-inner">
        <button className="link" onClick={onBack}>
          <ArrowLeft />
          Back to finder
        </button>
        <div className="plan-title">
          <h1>Plan groups</h1>
          <p>Compare nearby shelters for up to 10 groups. Each group stays together.</p>
        </div>
        {error}
        {!offline && Object.values(shift.sites).every((s) => s.checked + shift.freshness <= shift.now) && (
          <div className="plan-warning row between wrap">
            All availability checks have expired. Ask a caretaker to update the count.
            {!shift.team && (
              <button className="link" disabled={locked} onClick={onReset}>
                Reset demo shift
              </button>
            )}
          </div>
        )}
        {offline && (
          <p className="plan-warning" role="alert">
            {warning}
          </p>
        )}
        {waiting && (
          <div className="plan-warning row between wrap">
            Wait for the caretaker’s reply before planning the remaining groups.
            <button className="link" onClick={() => onRequest(waiting.id)}>
              View {waiting.id} <ArrowRight />
            </button>
          </div>
        )}
        <div className="planner-grid">
          <section className="plan-card plan-drafts">
            <div className="row between wrap">
              <h2>Unsent groups · {groups.length}</h2>
              <button
                className="link"
                disabled={locked}
                onClick={() => (groups.length ? setReplace(true) : example())}
              >
                <ListPlus />
                Load example
              </button>
            </div>
            {!groups.length && <p>Start with the three-group example or add groups from the finder.</p>}
            {groups.map((g, i) => (
              <div key={g.draftId} className="draft-line row">
                <span>{i + 1}</span>
                <button disabled={locked} aria-label={`Edit group ${i + 1}`} onClick={() => edit(g)}>
                  <strong>{shift.origins[g.origin].name}</strong>
                  <p>{requirements(g)}</p>
                  <Pencil />
                </button>
                <button
                  className="square"
                  disabled={locked}
                  aria-label={`Remove group ${i + 1}`}
                  onClick={() => update(groups.filter((x) => x !== g))}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            {groups.length < 10 && (
              <button disabled={locked} className="secondary full" onClick={() => edit(draft(need))}>
                <Plus />
                Add group
              </button>
            )}
            <p className="plan-small">
              {groups.length === 10 ? 'Group limit reached. ' : ''}Drafts stay in this tab until you reload or
              reset the shift.
            </p>
            <button className="primary full" disabled={!canCompare} onClick={compare}>
              {plan ? <RefreshCw /> : <ChartNoAxesColumn />}
              {compareLabel}
            </button>
            {issue && (
              <p className="plan-warning" role="alert">
                {issue}
              </p>
            )}
          </section>
          <div className="plan-card plan-results" ref={results} tabIndex={-1} aria-busy={loading}>
            <div className="row between wrap">
              <h2>{plan ? 'Proposed placements' : 'Shelter availability'}</h2>
              {plan && !stale && (
                <span className="row plan-timer">
                  <Clock3 />
                  {remaining}s to review
                </span>
              )}
            </div>
            <p className="plan-caption">Simulated shelters · Suggestions only · No new holds</p>
            <div className="sr-only" role="status">
              {loading
                ? 'Comparing plans'
                : plan
                  ? `Nearest first: ${people(plan.nearest.people)}. Joint plan: ${people(plan.joint.people)}.`
                  : ''}
            </div>
            {plan ? (
              <>
                {stale && !offline && (
                  <div role="alert" className="plan-warning row between wrap">
                    {warning}
                    <button className="link" disabled={!canCompare} onClick={compare}>
                      Compare again <RefreshCw />
                    </button>
                  </div>
                )}
                {shift.adviceMode === 'preview' && (
                  <p className="plan-warning">Preview only. Use the finder to request space manually.</p>
                )}
                <PlanResults
                  plan={plan}
                  previous={previous}
                  groups={groups}
                  shift={shift}
                  disabled={stale || locked || loading}
                  review={setReview}
                />
              </>
            ) : (
              <div className="planner-inventory">
                {Object.values(shift.sites)
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((s) => {
                    const fresh = s.checked > 0 && s.checked + shift.freshness > shift.now
                    return (
                      <div className="row" key={s.id}>
                        <ShelterArt id={s.id} />
                        <div>
                          <strong>{s.name}</strong>
                          <p>{fresh ? `${s.free} free · ${age(s, shift.now)}` : 'Update needed'}</p>
                        </div>
                      </div>
                    )
                  })}
              </div>
            )}
            <div className="plan-info row">
              <Info />
              <p>
                Nearest first uses entry order. The joint plan prioritizes people, then groups, then shorter
                trips. Pending requests count against suggestions. Distances are straight-line estimates.
              </p>
            </div>
          </div>
        </div>
      </div>
      {editing && (
        <Dialog
          title={editorIndex < 0 ? 'Add group' : `Edit group ${editorIndex + 1}`}
          onClose={() => edit(undefined)}
        >
          {editorIndex < 0 && <p>Start with the current finder filters or adjust them below.</p>}
          <label>
            Landmark
            <select value={editing.origin} onChange={(e) => edit({ ...editing, origin: e.target.value })}>
              {Object.entries(shift.origins).map(([id, o]) => (
                <option value={id} key={id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Group size
            <select value={editing.size} onChange={(e) => edit({ ...editing, size: Number(e.target.value) })}>
              {Array.from({ length: 20 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {people(i + 1)}
                </option>
              ))}
            </select>
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={editing.family}
              onChange={(e) => edit({ ...editing, family: e.target.checked })}
            />
            Family
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={editing.access}
              onChange={(e) => edit({ ...editing, access: e.target.checked })}
            />
            Step-free access
          </label>
          <button
            className="primary"
            onClick={() =>
              update(
                editorIndex < 0
                  ? [...groups, editing]
                  : groups.map((g, i) => (i === editorIndex ? editing : g)),
              )
            }
          >
            <UsersRound />
            {editorIndex < 0 ? 'Add to plan' : 'Save group'}
          </button>
        </Dialog>
      )}
      {replace && (
        <Dialog title="Replace unsent groups?" onClose={() => setReplace(false)}>
          <p>
            The example replaces your drafts with three groups. It leaves existing requests and availability
            unchanged.
          </p>
          <button className="primary" onClick={example}>
            Replace drafts
          </button>
        </Dialog>
      )}
      {review !== undefined && row && plan && (
        <Dialog title={`Review group ${review + 1}`} onClose={() => setReview(undefined)}>
          <div>
            <h3>{shift.origins[groups[review].origin].name}</h3>
            <p>{requirements(groups[review])}</p>
          </div>
          <Destination item={row.joint} shift={shift} />
          {row.joint.site !== null && row.nearest.site !== null && row.joint.m > row.nearest.m && (
            <p className="plan-warning">
              This is {metres(row.joint.m - row.nearest.m)} farther than {shift.sites[row.nearest.site].name}{' '}
              in the nearest-first plan. Check that the group can reach the shelter safely within the
              10-minute hold.
            </p>
          )}
          {row.joint.site !== null && <Tradeoffs plan={plan} />}
          <p>
            {row.joint.site === null
              ? 'Flag this group for follow-up in your simulated queue. No shelter will be contacted.'
              : 'Send only this group’s simulated request. The caretaker has 90 seconds to respond. Wait for confirmation before travelling.'}
          </p>
          {stale && (
            <div role="alert" className="plan-warning">
              {warning}
              <button className="link" onClick={compare} disabled={!canCompare}>
                Replan <RefreshCw />
              </button>
            </div>
          )}
          <button className="primary" disabled={locked || stale} onClick={send}>
            {row.joint.site === null ? 'Flag for follow-up' : 'Send request'}
            <ArrowRight />
          </button>
        </Dialog>
      )}
    </main>
  )
}
