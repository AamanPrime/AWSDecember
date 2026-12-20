import { locations, separation, type RecordSite } from './directory'
import { parse } from './Voice'

export type Shelter = Omit<RecordSite, 'nights'> & {
  free: number | null
  occupied: number | null
  incoming?: number
  nights?: (number | null)[]
  anchor?: string
  ref?: string
  place?: string
  areaPlace?: string
}
export type Feed = {
  date: string
  dates?: string[]
  demandVersion: number
  period: string
  retrieved: number
  stale: boolean
  sites: Shelter[]
}
export type Origin = { lat: number; lon: number }
export type Group = {
  origin: string
  size: number
  purpose: string
  access: boolean
}
export type Journey = {
  id: string
  code: string
  size: number
  purpose: string
  state: string
  started: number
  updated: number
}
export const next: Record<string, string[]> = {
  planned: ['travelling', 'cancelled'],
  travelling: ['arrived', 'turned away', 'cancelled'],
  arrived: ['admitted', 'turned away'],
}
export const purposes = [
  'General',
  'Families',
  'Women',
  'Children',
  'Drug addicts',
  'Recovery Shelter',
  'Disabled Person',
]
export const initial: Group = {
  origin: '',
  size: 1,
  purpose: 'General',
  access: false,
}
export function point(name: string, gps?: Origin) {
  if (name === 'GPS') return gps
  const pos = locations[name]
  return pos ? { lat: pos[0], lon: pos[1] } : undefined
}
export function reported(s: Shelter) {
  return s.quality === 'reported' || s.quality === 'reversed'
}
export function distance(s: Shelter, origin?: Origin) {
  return origin && s.lat && s.lon ? separation({ lat: s.lat, lon: s.lon }, origin) : Infinity
}
export function spare(s: Shelter, extra = 0) {
  return s.capacity === null
    ? null
    : Math.max(
        0,
        s.capacity +
          Math.floor((s.capacity * extra) / 100) -
          (s.occupied ?? s.capacity - Math.floor(s.capacity / 4)) -
          (s.incoming ?? 0),
      )
}
export function directions(s: Shelter, origin?: Origin, travelmode = 'driving') {
  const params = new URLSearchParams({
    api: '1',
    travelmode,
    destination: s.place ? s.name + ', Delhi' : `${s.lat},${s.lon}`,
  })
  if (s.place) params.set('destination_place_id', s.place)
  if (origin) params.set('origin', `${origin.lat},${origin.lon}`)
  return 'https://www.google.com/maps/dir/?' + params
}
const hindi: Record<string, string> = {
  एम्स: 'AIIMS',
  'आनंद विहार': 'Anand Vihar',
  'कश्मीरी गेट': 'Kashmere Gate',
  'दिल्ली गेट': 'Delhi Gate',
  'करोल बाग': 'Karol Bagh',
  रोहिणी: 'Rohini',
  द्वारका: 'Dwarka',
  निज़ामुद्दीन: 'Nizamuddin',
  निजामुद्दीन: 'Nizamuddin',
  यमुना: 'Yamuna',
  'जामा मस्जिद': 'Jama Masjid',
  'नेहरू प्लेस': 'Nehru Place',
  सफदरजंग: 'Safdarjung',
  'गीता कॉलोनी': 'Geeta Colony',
  शाहदरा: 'Shahdara',
  'कनॉट प्लेस': 'Connaught Place',
  'इंडिया गेट': 'India Gate',
  'सराय काले खां': 'Sarai Kale Khan',
  'बंगला साहिब': 'Bangla Sahib',
  सराय: 'Sarai',
  गांधी: 'Gandhi',
  नगर: 'Nagar',
  अस्पताल: 'Hospital',
  दक्षिण: 'South',
  पूर्व: 'East',
  उत्तर: 'North',
  पश्चिम: 'West',
}
export function translated(input: string) {
  let text = input.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
  for (const [from, to] of Object.entries(hindi)) text = text.replaceAll(from, to)
  return text.trim().toLowerCase()
}
export function assisted(text: string, g: Group) {
  const words = translated(text)
  const draft = parse(text, {
    origin: '',
    size: g.size,
    access: g.access,
    family: false,
  }).draft
  const origin =
    Object.keys(locations).find((k) => words.includes(k.toLowerCase())) ||
    (/nizamuddin/.test(words) ? 'Nizamuddin Station' : '')
  const purpose = draft.family ? 'Families' : /women|महिला/.test(words) ? 'Women' : g.purpose
  const query = origin
    ? ''
    : words
        .replace(/(?:\d+|एक|दो|तीन|चार|पाँच|पांच|छह|one|two|three|four|five)\s*(?:people|persons|लोग)/g, '')
        .replace(
          /के लिए|के पास|आश्रय|चाहिए|महिलाओं|महिला|परिवार|रैन बसेरा|खोजें|shelters?|near|for |women|famil(?:y|ies)/g,
          ' ',
        )
        .trim()
  return {
    query,
    group: {
      origin: origin || g.origin,
      purpose,
      access: draft.access,
      size: /^(?:ns\s*)?\d+$/.test(words) ? g.size : draft.size,
    },
  }
}
