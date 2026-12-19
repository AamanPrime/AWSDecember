export type Point = { name: string; x: number; y: number }
export type Site = Point & {
  id: string
  area: string
  free: number
  held: number
  family: boolean
  access: boolean
  checked: number
  version: number
}
export type Need = { origin: string; size: number; family: boolean; access: boolean }
export type Entry = { at: number; site: string; label: string }
export type Case = Need & {
  owner?: string
  id: string
  site: string
  state: 'PENDING' | 'HELD' | 'OPEN' | 'CANCELLED' | 'ADMITTED' | 'HELP'
  code?: string
  tries: number
  version: number
  until: number
  events: Entry[]
}
export type Shift = {
  accountsEnabled: boolean
  team?: {
    name: string
    username: string
    admin: boolean
    desks?: Record<string, boolean>
    members?: Record<string, { role: string; status: 'pending' | 'active' | 'suspended' }>
  }
  adviceMode?: 'off' | 'preview' | 'send'
  version: number
  role: string
  now: number
  freshness: number
  sites: Record<string, Site>
  demoLocations: Record<string, { lat: number; lon: number }>
  cases: Case[]
  origins: Record<string, Point>
  caseId: string
}
export type Command = Partial<Need> & {
  advice?: AdviceRef
  action: string
  site?: string
  id?: string
  version?: number
  code?: string
  free?: number
}
export type GroupDraft = Need & { draftId: string }
type AdviceRef = {
  v: number
  policy: string
  draftId: string
  shiftVersion: number
  siteVersion: number
  issuedAt: number
  deadline: number
  mac: string
}
export type Placement =
  | { site: string; m: number; advice?: AdviceRef }
  | { site: null; reason: 'NO_ELIGIBLE_SITE' | 'COMPETING_DEMAND' | 'LIMIT_UNASSIGNED' }
export type PlanRow = {
  draftId: string
  nearest: Placement
  joint: Placement
  excluded: Record<string, string>
}
export type Comparison = {
  policy: string
  status: 'OPTIMAL' | 'FEASIBLE_LIMIT'
  shiftVersion: number
  issuedAt: number
  deadline: number
  nearest: { people: number; groups: number }
  joint: { people: number; groups: number }
  rows: PlanRow[]
  excessPending: Record<string, number>
}
export const defaultNeed: Need = { origin: 'stadium', size: 3, family: true, access: true }
export const labels = {
  PENDING: 'Awaiting reply',
  HELD: 'Places held',
  OPEN: 'Needs a backup',
  ADMITTED: 'Received',
  CANCELLED: 'Cancelled',
  HELP: 'Needs follow-up',
}
export const closed = (c: Case) => c.state === 'ADMITTED' || c.state === 'CANCELLED'
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) / 85.4
export const km = (a: Point, b: Point) => `${distance(a, b).toFixed(1)} km`
export function reason(s: Site, n: Need, shift: Shift) {
  if (shift.team?.desks && !shift.team.desks[s.id]) return 'No approved caretaker'
  if (n.family && !s.family) return 'Cannot keep the family together'
  if (n.access && !s.access) return 'Step-free access unverified'
  if (s.checked + shift.freshness <= shift.now) return 'Update needed'
  if (s.free < n.size) return s.free === 0 ? 'Full' : 'Too few places'
  return ''
}
export function age(site: Site, now: number) {
  if (!site.checked) return 'Update needed'
  const minutes = Math.floor(Math.max(0, now - site.checked) / 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)} hr ago`
  return minutes ? `${minutes} min ago` : 'Just now'
}
export const time = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
    hour12: false,
  })
export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}
export async function api<T>(path: string, body?: object, key?: string): Promise<T> {
  const res = await fetch('/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionStorage.token || ''}`,
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(13000),
  })
  const data = await res.json()
  if (!res.ok) throw new ApiError(data.message, res.status)
  return data
}
export async function start(role: string, reset = false) {
  const { token } = await api<{ token: string }>(
    `demo?role=${encodeURIComponent(role)}${reset ? '&reset=yes' : ''}`,
    {},
  )
  sessionStorage.token = token
  return refresh()
}
export const refresh = () => api<Shift>('shift')
export const send = (cmd: Command, key: string) => api<Shift>('commands', cmd, key)
export const compareGroups = (shiftVersion: number, drafts: GroupDraft[]) =>
  api<Comparison>('advice', { shiftVersion, drafts })

export type ReplayFrame = {
  now: number
  origin: Point
  events: {
    at: number
    id: string
    site: string
    action: string
    role: string
    status: number
    title: string
  }[]
  total: number
  version: number
  sites: Record<string, Site>
  cases: Record<string, Case>
}
export const replayStep = (run: string, step: number) => api<ReplayFrame>('replay', { run, step })
