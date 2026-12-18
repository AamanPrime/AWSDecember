export type RecordSite = {
  code: string
  name: string
  type: string
  purpose?: string
  district?: string
  capacity: number | null
  nights: (number | null)[]
  quality: 'reported' | 'reversed' | 'missing' | 'invalid' | 'review'
  lat?: number
  lon?: number
}

export type Snapshot = {
  source: string
  retrieved: string
  dates: string[]
  sites: RecordSite[]
}

export type Mapped = RecordSite & { lat: number; lon: number }
export function mapped(site: RecordSite): site is Mapped {
  return site.lat != null && site.lon != null
}

export const locations: Record<string, [number, number]> = {
  AIIMS: [28.567, 77.209],
  'Anand Vihar': [28.6469, 77.316],
  'Connaught Place': [28.6328, 77.2197],
  'Dwarka Sector 12': [28.5921, 77.0406],
  'India Gate': [28.6129, 77.2295],
  'JLN Stadium': [28.584, 77.233],
  'Kashmere Gate': [28.6675, 77.2281],
  'Nehru Place': [28.5515, 77.2518],
  'Nizamuddin Station': [28.589, 77.255],
  'Rohini West': [28.7149, 77.1155],
}

export function distanceKm(site: RecordSite, landmark: string) {
  if (!mapped(site) || !locations[landmark]) return Infinity
  const [lat, lon] = locations[landmark]
  const rad = Math.PI / 180
  const h =
    Math.sin(((site.lat - lat) * rad) / 2) ** 2 +
    Math.cos(site.lat * rad) * Math.cos(lat * rad) * Math.sin(((site.lon - lon) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

export function findRecords(sites: RecordSite[], query: string, district: string, landmark: string) {
  const input = query.toLowerCase().trim()
  const terms = input.split(/\s+/)
  const code = input.match(/^(?:ns[\s-]*)?#?(\d+)$/)?.[1]
  return sites
    .filter((site) => {
      if (district && site.district !== district) return false
      if (code) return Number(code) === Number(site.code)
      const text = [site.name, site.code, site.district, site.purpose, site.type].join(' ').toLowerCase()
      return terms.every((term) => text.includes(term === 'family' ? 'famil' : term))
    })
    .sort((a, b) => distanceKm(a, landmark) - distanceKm(b, landmark) || Number(a.code) - Number(b.code))
}

export function reportDate(day: string) {
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}
