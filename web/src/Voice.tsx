import { useEffect, useRef, useState } from 'react'
import { Mic, Square, Volume2 } from 'lucide-react'
import { closed, distance, km, labels, reason, type Case, type Need, type Shift } from './model'

type Recognizer = {
  lang: string
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onend: () => void
  onerror: () => void
  start: () => void
  abort: () => void
}
export type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognizer
  webkitSpeechRecognition?: new () => Recognizer
}
const landmarks: Record<string, [string, RegExp]> = {
  aiims: ['एम्स', /\b(aiims|aims)\b|एम्स/],
  stadium: ['जेएलएन स्टेडियम', /stadium|jln|स्टेडियम|जेएलएन/],
  market: ['खान मार्केट', /khan market|खान मार्केट|ख़ान मार्केट/],
  station: ['निज़ामुद्दीन स्टेशन', /nizamuddin|निज़?ामुद्दीन/],
  india: ['इंडिया गेट', /india gate|इंडिया गेट/],
  ina: ['आईएनए मेट्रो', /\bi\.?\s?n\.?\s?a\b|आई ?एन ?ए/],
}
const hindiStatus: Record<Case['state'], string> = {
  PENDING: 'जवाब का इंतज़ार है',
  HELD: 'जगह अस्थायी रूप से रोकी गई है',
  OPEN: 'दूसरा आश्रय चुनें',
  CANCELLED: 'अनुरोध रद्द हुआ',
  ADMITTED: 'पहुँच की पुष्टि हुई',
  HELP: 'आगे मदद की ज़रूरत है',
}
const numbers = [
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस',
  'ek do teen chaar paanch chhe saat aath nau das',
].map((line) => line.split(' '))

// Unmentioned or ambiguous fields stay as they were. Never turn off a constraint by dictation.
export function parse(text: string, base: Need) {
  const normalized = text
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/पांच/g, 'पाँच')
    .replace(/छः/g, 'छह')
    .replace(/(?<!इंडिया )गेट \d+|(?<!india )gate \d+/g, '')
  const origins = Object.keys(landmarks).filter((id) => landmarks[id][1].test(normalized))
  const sizes = normalized.split(/[\s,.;।!?]+/).flatMap((word) => {
    if (/^\d+$/.test(word)) return [Number(word)]
    if (word === 'do' && /\bdo (not|we|i|you)\b/.test(normalized)) return []
    return numbers.map((list) => list.indexOf(word) + 1).filter(Boolean)
  })
  const count = sizes.length === 1 && sizes[0] >= 1 && sizes[0] <= 20 ? sizes[0] : undefined
  const fields: Partial<Need> = {}
  if (count) fields.size = count
  if (origins.length === 1) fields.origin = origins[0]
  if (/family|families|परिवार|परिवारों|फैमिली|parivar/.test(normalized)) fields.family = true
  if (/step[ -]?free|wheelchair|no stairs|ramp|व्हीलचेयर|व्हील चेयर|सीढ़|सीढ|रैंप/.test(normalized))
    fields.access = true
  return { draft: { ...base, ...fields }, count, location: origins.length === 1 }
}

export default function Voice({
  shift,
  current,
  need,
  allowSearch,
  offline,
  onApply,
}: {
  shift: Shift
  current?: Case
  need: Need
  allowSearch: boolean
  offline: boolean
  onApply: (need: Need) => void
}) {
  const [hi, setHindi] = useState(() => localStorage.getItem('voiceLang') === 'hi-IN')
  const lang = hi ? 'hi-IN' : 'en-IN'
  const [text, setText] = useState('')
  const [draft, setDraft] = useState(need)
  const [warning, setWarning] = useState('')
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const recognition = useRef<Recognizer | null>(null)
  const speech = useRef<SpeechSynthesisUtterance | null>(null)
  const browser = window as SpeechWindow
  const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition
  const caretaker = shift.role !== 'volunteer'
  const active = shift.cases.filter(
    (c) => !closed(c) && (!caretaker || c.state === 'HELD' || c.state === 'PENDING'),
  )
  const desk = shift.sites[shift.role]
  const stale = desk && desk.checked + shift.freshness <= shift.now
  const origin = shift.origins[draft.origin]
  const matches = Object.values(shift.sites)
    .filter((s) => !reason(s, draft, shift))
    .sort((a, b) => distance(origin, a) - distance(origin, b))
  const first = matches[0]
  const status = offline
    ? hi
      ? 'ऑफ़लाइन हैं। फिर से जुड़ें।'
      : 'Offline. Reconnect to verify status.'
    : current
      ? hi
        ? `${current.size} लोग। ${hindiStatus[current.state]}।`
        : `Group of ${current.size}. ${labels[current.state]}.`
      : caretaker
        ? hi
          ? `${active.length} सक्रिय अनुरोध। ${stale ? 'खाली जगह की जानकारी अपडेट करें।' : `${desk.free} खाली जगह।`}`
          : `${active.length} active requests. ${stale ? 'Update availability.' : `${desk.free} free places.`}`
        : hi
          ? `${active.length} सक्रिय अनुरोध।`
          : `${active.length} active requests.`
  const summary = !allowSearch
    ? ''
    : hi
      ? `${landmarks[draft.origin][0]} से ${draft.size} लोगों के लिए ${matches.length} विकल्प। ${first ? `सबसे पास ${first.name}, ${distance(origin, first).toFixed(1)} किलोमीटर।` : ''}`
      : `${matches.length} matches for ${draft.size} from ${origin.name}. ${first ? `Closest: ${first.name}, ${km(origin, first)}.` : ''}`
  const message = `${hi ? 'यह एक अभ्यास है।' : 'Simulation only.'} ${status} ${summary}`
  function stop() {
    const active = recognition.current
    recognition.current = null
    active?.abort()
    if (speech.current) {
      speech.current = null
      window.speechSynthesis?.cancel()
    }
  }
  function cancel() {
    stop()
    setListening(false)
    setSpeaking(false)
  }
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [])
  useEffect(() => {
    if (!allowSearch && recognition.current) cancel()
    if (speech.current && speech.current.text !== message) cancel()
  }, [allowSearch, message])
  function review(value: string) {
    const result = parse(value, need)
    setText(value)
    setDraft(result.draft)
    setWarning(
      result.count && result.location
        ? ''
        : hi
          ? 'संख्या या जगह स्पष्ट नहीं है। नीचे सभी फ़ील्ड जाँचें।'
          : 'Missing or unclear size or landmark. Check the fields below.',
    )
  }
  function listen() {
    if (!Recognition) return
    cancel()
    setWarning('')
    const failed = () =>
      setWarning(
        hi ? 'आवाज़ नहीं मिली। नीचे लिखें।' : 'Could not hear you. Check microphone access or type below.',
      )
    try {
      const input = new Recognition()
      recognition.current = input
      input.lang = lang
      let received = false
      input.onresult = (e) => {
        const transcript = e.results[0]?.[0]?.transcript?.trim()
        if (recognition.current === input && transcript) {
          received = true
          review(transcript.slice(0, 200))
        }
      }
      input.onend = () => {
        if (recognition.current === input) {
          if (!received) failed()
          recognition.current = null
          setListening(false)
        }
      }
      input.onerror = input.onend
      setListening(true)
      input.start()
    } catch {
      recognition.current = null
      setListening(false)
      failed()
    }
  }
  function speak() {
    cancel()
    const failed = () =>
      setWarning(
        hi
          ? 'हिंदी आवाज़ उपलब्ध नहीं है। ऊपर का विवरण पढ़ें।'
          : 'No matching voice available. Read the summary above.',
      )
    try {
      const utterance = new SpeechSynthesisUtterance(message)
      utterance.lang = lang
      const voices = window.speechSynthesis.getVoices()
      const voice =
        voices.find((v) => v.lang === lang) || voices.find((v) => v.lang.startsWith(lang.slice(0, 2)))
      if (!voice && voices.length) return failed()
      if (voice) utterance.voice = voice
      speech.current = utterance
      const done = () => {
        if (speech.current === utterance) {
          speech.current = null
          setSpeaking(false)
        }
      }
      utterance.onend = done
      utterance.onerror = () => {
        if (speech.current === utterance) failed()
        done()
      }
      setSpeaking(true)
      window.speechSynthesis.speak(utterance)
    } catch {
      cancel()
      failed()
    }
  }
  return (
    <div className="actions voice-form" lang={lang}>
      <div className="team-tabs" role="group" aria-label="Language">
        {['English', 'हिन्दी'].map((label, i) => (
          <button
            key={label}
            aria-pressed={hi === !!i}
            onClick={() => {
              cancel()
              setHindi(!!i)
              setWarning('')
              localStorage.setItem('voiceLang', i ? 'hi-IN' : 'en-IN')
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="team-identity">
        <p aria-live="polite">{message}</p>
        <button className="link" onClick={speaking ? cancel : speak}>
          {speaking ? <Square /> : <Volume2 />}
          {speaking ? (hi ? 'रोकें' : 'Stop reading') : hi ? 'सुनें' : 'Read aloud'}
        </button>
      </div>
      {warning && (
        <p className="note" role="status">
          {warning}
        </p>
      )}
      {allowSearch && (
        <>
          <p>
            {hi
              ? 'उदाहरण: “एम्स से चार लोग, परिवार, व्हीलचेयर।”'
              : 'Try “Four people at AIIMS, family, wheelchair.”'}
          </p>
          {Recognition ? (
            <>
              <p className="small">
                {hi
                  ? 'माइक चालू करने पर ब्राउज़र आवाज़ ऑनलाइन भेज सकता है। नाम या कोड न बोलें।'
                  : 'Your browser may process speech online. Leave out names and arrival codes.'}
              </p>
              <button className="secondary" onClick={listening ? cancel : listen}>
                {listening ? <Square /> : <Mic />}
                {listening ? (hi ? 'सुनना बंद करें' : 'Stop listening') : hi ? 'माइक चालू करें' : 'Start microphone'}
              </button>
            </>
          ) : (
            <p>
              {hi
                ? 'इस ब्राउज़र में माइक की सुविधा नहीं है। नीचे लिखें।'
                : 'Speech recognition unavailable. Type below instead.'}
            </p>
          )}
          <label>
            {hi ? 'बोलें या लिखें' : 'Speak or type'}
            <input
              maxLength={200}
              autoComplete="off"
              value={text}
              disabled={listening}
              onChange={(e) => review(e.target.value)}
            />
          </label>
          <p>
            {hi
              ? 'फ़िल्टर जाँचें। जिनका ज़िक्र नहीं किया वे नहीं बदलेंगे।'
              : 'Review the filters. Unspecified fields keep their finder values.'}
          </p>
          <div className="voice-fields">
            <label>
              {hi ? 'जगह' : 'Landmark'}
              <select value={draft.origin} onChange={(e) => setDraft({ ...draft, origin: e.target.value })}>
                {Object.entries(shift.origins).map(([id, o]) => (
                  <option key={id} value={id}>
                    {hi ? landmarks[id][0] : o.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {hi ? 'लोग' : 'People'}
              <select
                value={draft.size}
                onChange={(e) => setDraft({ ...draft, size: Number(e.target.value) })}
              >
                {Array.from({ length: 20 }, (_, i) => (
                  <option key={i}>{i + 1}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="row wrap">
            <label className="row">
              <input
                type="checkbox"
                checked={draft.family}
                onChange={(e) => setDraft({ ...draft, family: e.target.checked })}
              />
              {hi ? 'परिवार' : 'Family'}
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={draft.access}
                onChange={(e) => setDraft({ ...draft, access: e.target.checked })}
              />
              {hi ? 'बिना सीढ़ियों के' : 'Step-free'}
            </label>
          </div>
          <button className="primary" disabled={listening} onClick={() => onApply(draft)}>
            {hi ? 'विकल्प देखें' : 'Show matches'} ({matches.length})
          </button>
          <p className="small">
            {hi ? 'इससे कोई अनुरोध नहीं भेजा जाएगा।' : 'This changes your search only. No request is sent.'}
          </p>
        </>
      )}
    </div>
  )
}
