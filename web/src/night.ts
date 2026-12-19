import { api } from './model'

export type Scenario = {
  area: string
  groups: number
  capacity: number
  access: number
  seed: number
  closed: string
}
export type Match = { site: string | null; m?: number; reason?: string }
type Location = { lat: number; lon: number; family: boolean; access: boolean }
export type Arrival = Location & {
  origin: string
  hour: number
  size: number
  nearest: Match
  joint: Match
}
export type Night = {
  scenario: Scenario
  sites: Record<string, Location & { capacity: number }>
  rows: Arrival[]
}

export const runNight = (settings: Scenario) => api<Night>('impact', settings)
export const hourLabel = (index: number) => `${String((19 + index) % 24).padStart(2, '0')}:00`
export const percent = (n: number, total: number) => (total ? `${((100 * n) / total).toFixed(1)}%` : '—')

function totals() {
  return { people: 0, groups: 0, stepFree: 0, family: 0, personMetres: 0, longest: 0 }
}

// Use the same ledger for the dashboard, hour chart, site drill-down and download.
export function summarize(night: Night) {
  const hours = Array.from({ length: 10 }, () => ({ demand: 0, nearest: 0, joint: 0 }))
  const sites = Object.fromEntries(Object.keys(night.sites).map((id) => [id, { nearest: 0, joint: 0 }]))
  const result = {
    people: 0,
    stepFree: 0,
    family: 0,
    gained: 0,
    lost: 0,
    longer: 0,
    sites,
    hours,
    places: Object.values(night.sites).reduce((sum, site) => sum + site.capacity, 0),
    nearest: totals(),
    joint: totals(),
  }
  for (const row of night.rows) {
    result.people += row.size
    if (row.access) result.stepFree += row.size
    if (row.family) result.family += row.size
    if (row.joint.site && !row.nearest.site) result.gained++
    if (row.nearest.site && !row.joint.site) result.lost++
    if (row.nearest.site && row.joint.site && (row.joint.m || 0) > (row.nearest.m || 0)) result.longer++
    hours[row.hour].demand += row.size
    for (const method of ['nearest', 'joint'] as const) {
      const { site, m = 0 } = row[method]
      if (!site) continue
      const sum = result[method]
      sum.groups++
      sum.people += row.size
      if (row.access) sum.stepFree += row.size
      if (row.family) sum.family += row.size
      sum.personMetres += row.size * m
      sum.longest = Math.max(sum.longest, m)
      sites[site][method] += row.size
      hours[row.hour][method] += row.size
    }
  }
  return result
}
