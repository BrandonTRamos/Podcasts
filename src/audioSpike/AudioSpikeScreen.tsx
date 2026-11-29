import { useCallback, useEffect, useState } from 'react'
import { formatClock, formatDuration, formatMegabytes } from '../format'
import type { DataApi, Episode } from '../services'
import { describeCheck, describeRecord } from './describe'
import type { NativeAudio, NativeSpike, NativeState, StoredFile } from './native'
import { type Check, readChecks } from './report'
import { clearTimestamps, readTimestamps, startTimestamps } from './timestamps'

interface Item {
  url: string
  title: string
}

interface Chosen {
  first: Item
  second: Item
}

/** Not under the timestamps' prefix, so clearing those leaves it. */
const CHOSEN_KEY = 'tincan.audioSpikeItems'
const NOTHING: Item = { url: '', title: '' }
const SPEEDS = [0.5, 1, 1.5, 2, 2.5, 3]
/** How long to wait for an item's length. */
const LENGTH_TIMEOUT_MS = 30_000

function storedChoice(): Chosen {
  try {
    return { first: NOTHING, second: NOTHING, ...JSON.parse(localStorage.getItem(CHOSEN_KEY) ?? '{}') }
  } catch {
    return { first: NOTHING, second: NOTHING }
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Ticket 02's test screen: runs the owner's checks of native audio and shows what they found. Thrown away after them. */
export function AudioSpikeScreen({
  native: { audio, spike },
  observeEpisodes,
}: {
  native: { audio: NativeAudio; spike: NativeSpike }
  /** Null when this build has no backend to ask. */
  observeEpisodes: DataApi['observeLatestEpisodes'] | null
}) {
  const [chosen, setChosen] = useState(storedChoice)
  const [minutes, setMinutes] = useState('30')
  const [storedSecond, setStoredSecond] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [state, setState] = useState<NativeState | null>(null)
  const [stored, setStored] = useState<StoredFile>({})
  const [storing, setStoring] = useState(false)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [episodes, setEpisodes] = useState<Episode[] | null>(null)

  useEffect(() => startTimestamps(), [])

  useEffect(
    () => observeEpisodes?.({ next: setEpisodes, error: () => setFailure('Couldn’t load the latest episodes') }),
    [observeEpisodes],
  )

  // Asks native code only while the screen shows, and native code never calls
  // JavaScript: nothing but iOS decides whether JavaScript runs while locked.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== 'visible') return
      Promise.all([audio.getState(), spike.getStored()]).then(
        ([newState, newStored]) => {
          setState(newState)
          setStored(newStored)
        },
        (error) => setFailure(messageOf(error)),
      )
    }
    look()
    const timer = setInterval(look, 1000)
    return () => clearInterval(timer)
  }, [audio, spike])

  function choose(which: keyof Chosen, item: Item) {
    const next = { ...chosen, [which]: item }
    setChosen(next)
    localStorage.setItem(CHOSEN_KEY, JSON.stringify(next))
  }

  async function attempt(action: () => Promise<unknown>) {
    setFailure(null)
    try {
      await action()
    } catch (error) {
      setFailure(messageOf(error))
    }
  }

  const storedItem = stored.url ? { id: 'stored', url: stored.url, title: 'Stored file' } : null
  const firstItem = chosen.first.url ? { id: 'first', ...chosen.first } : null
  const secondItem = storedSecond ? storedItem : chosen.second.url ? { id: 'second', ...chosen.second } : null
  const items = [firstItem, secondItem].filter((item) => item !== null)
  const minutesToPlay = Number(minutes)

  /** Waits until the item's length is known, then moves to where that much of it is left. */
  async function leave(seconds: number) {
    const deadline = Date.now() + LENGTH_TIMEOUT_MS
    let now = await audio.getState()
    while (now.duration === undefined) {
      if (now.error) throw new Error(now.error)
      if (Date.now() > deadline) throw new Error('The first item’s length could not be found, so it was not started')
      await new Promise((resolve) => setTimeout(resolve, 250))
      now = await audio.getState()
    }
    if (now.duration > seconds) await audio.seek({ position: now.duration - seconds })
  }

  async function start(label: string, queue: typeof items, atSpeed: number, secondsToPlay?: number) {
    setStarting(true)
    await attempt(async () => {
      await spike.startCheck({ label })
      await audio.setQueue({ items: queue })
      setSpeed(atSpeed)
      await audio.setSpeed({ speed: atSpeed })
      if (secondsToPlay !== undefined) await leave(secondsToPlay)
      await audio.play()
    })
    setStarting(false)
  }

  async function store(url: string) {
    setStoring(true)
    await attempt(async () => setStored(await spike.store({ url })))
    setStoring(false)
  }

  function chooseSpeed(next: number) {
    setSpeed(next)
    void attempt(() => audio.setSpeed({ speed: next }))
  }

  return (
    <main className="settings" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1rem)' }}>
      <div className="tray">
        <h1>Audio test</h1>
        <p className="settings-hint">
          Keep this screen open during a check: JavaScript writes its timestamps only while it is open.
        </p>
        <button type="button" onClick={() => void attempt(async () => leaveScreen(audio))}>
          Back to TinCan
        </button>
      </div>
      {failure && (
        <p role="alert" className="tray">
          {failure}
        </p>
      )}

      <section className="tray" aria-label="Player">
        <h2>Player</h2>
        <p>{describeState(state)}</p>
        {state?.error && <p>{state.error}</p>}
        <p>
          <button type="button" onClick={() => void attempt(() => audio.play())}>
            Play
          </button>{' '}
          <button type="button" onClick={() => void attempt(() => audio.pause())}>
            Pause
          </button>
        </p>
        <p>
          {SPEEDS.map((each) => (
            <button key={each} type="button" aria-pressed={each === speed} onClick={() => chooseSpeed(each)}>
              {`${each}x`}
            </button>
          ))}
        </p>
        <label>
          Speed: {speed}x
          <input
            type="range"
            min={0.5}
            max={3}
            step={0.05}
            value={speed}
            onChange={(event) => chooseSpeed(Number(event.target.value))}
          />
        </label>
      </section>

      <section className="tray" aria-label="Items">
        <h2>Items</h2>
        <ItemChoice name="First item" item={chosen.first} episodes={episodes} onChoose={(item) => choose('first', item)} />
        <ItemChoice name="Second item" item={chosen.second} episodes={episodes} onChoose={(item) => choose('second', item)} />
        {!episodes && <p className="settings-hint">Sign in to TinCan first to choose from its latest episodes.</p>}
        <p>
          <button type="button" disabled={!firstItem || storing} onClick={() => void store(chosen.first.url)}>
            Store the first item on the phone
          </button>
        </p>
        <p role="status">{describeStored(stored, storing)}</p>
      </section>

      <section className="tray" aria-label="Checks">
        <h2>Checks</h2>
        <label>
          Minutes of the first item to play
          <input type="text" inputMode="decimal" value={minutes} onChange={(event) => setMinutes(event.target.value)} />
        </label>
        <label>
          <span>
            <input
              type="checkbox"
              checked={storedSecond}
              disabled={!storedItem}
              onChange={(event) => setStoredSecond(event.target.checked)}
            />{' '}
            Use the stored file as the second item
          </span>
        </label>
        <p>
          <button
            type="button"
            className="primary"
            disabled={starting || items.length < 2 || !(minutesToPlay > 0)}
            onClick={() => void start('An hour locked', items, 1, minutesToPlay * 60)}
          >
            Start: an hour locked
          </button>
        </p>
        <p>
          <button
            type="button"
            className="primary"
            disabled={starting || !firstItem}
            onClick={() => void start('Play and lock at once', items, 1)}
          >
            Start: play and lock at once
          </button>
        </p>
        <p>
          <button
            type="button"
            className="primary"
            disabled={starting || !storedItem}
            onClick={() => storedItem && void start('Stored file', [storedItem], speed)}
          >
            Start: stored file
          </button>
        </p>
      </section>

      <Results spike={spike} onFailure={setFailure} />
    </main>
  )
}

/** Stops native audio, so it doesn't play on beside the web player, and opens the app. */
async function leaveScreen(audio: NativeAudio) {
  await audio.setQueue({ items: [] })
  window.location.replace('/')
}

function describeState(state: NativeState | null): string {
  if (!state) return 'Native code has not answered'
  if (!state.item) return 'Nothing loaded'
  const place = `${formatClock(state.position ?? 0)} of ${state.duration === undefined ? 'unknown' : formatClock(state.duration)}`
  return `${state.title}: ${state.status}${state.status === 'playing' ? ` at ${state.rate}x` : ''}, ${place}`
}

function describeStored({ bytes, received = 0, expected = -1 }: StoredFile, storing: boolean): string {
  if (storing) return `Fetching: ${formatMegabytes(received)}${expected > 0 ? ` of ${formatMegabytes(expected)}` : ''}. Keep the app open.`
  return bytes === undefined ? 'No file is stored on the phone' : `Stored on the phone: ${formatMegabytes(bytes)}`
}

function ItemChoice({
  name,
  item,
  episodes,
  onChoose,
}: {
  name: string
  item: Item
  episodes: Episode[] | null
  onChoose: (item: Item) => void
}) {
  return (
    <>
      {episodes && (
        <label>
          {name}: choose an episode
          <select
            value={item.url}
            onChange={(event) => {
              const episode = episodes.find(({ enclosureUrl }) => enclosureUrl === event.target.value)
              if (episode) onChoose({ url: episode.enclosureUrl, title: episode.title })
            }}
          >
            <option value="">None</option>
            {episodes.map(({ id, title, durationSeconds, enclosureUrl }) => (
              <option key={id} value={enclosureUrl}>
                {`${title} (${durationSeconds === null ? 'length unknown' : formatDuration(durationSeconds)})`}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {name}: address
        <input
          type="url"
          autoCapitalize="none"
          autoCorrect="off"
          value={item.url}
          onChange={(event) => onChoose({ url: event.target.value, title: event.target.value.split('/').at(-1) ?? '' })}
        />
      </label>
    </>
  )
}

/** What the checks found, newest first, read again whenever the app comes back to the foreground. */
function Results({ spike, onFailure }: { spike: NativeSpike; onFailure: (message: string) => void }) {
  const [checks, setChecks] = useState<Check[]>([])
  const [unwritten, setUnwritten] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [clearing, setClearing] = useState(false)

  const read = useCallback(async () => {
    const { text, failures, lastFailure } = await spike.readRecords()
    const timestamps = readTimestamps()
    const found = readChecks(text, timestamps)
    const warning = failures ? `${failures} native records could not be written or read: ${lastFailure}` : null
    setChecks(found)
    setUnwritten(warning)
    return { text, timestamps, found, warning }
  }, [spike])

  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') read().catch((error) => onFailure(messageOf(error)))
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [read, onFailure])

  const attempt = (action: () => Promise<unknown>) => void action().catch((error) => onFailure(messageOf(error)))

  async function copy(everything: boolean) {
    // Read first, so what is copied is all there is now.
    const { text, timestamps, found, warning } = await read()
    const parts = [
      `TinCan audio test, copied ${new Date().toString()}`,
      ...(warning ? [warning] : []),
      ...found.map((check) => [check.label, ...describeCheck(check), ...check.events.map(describeRecord)].join('\n')),
    ]
    if (everything) {
      parts.push(`NATIVE RECORDS (written by Swift alone)\n${text}`, `JAVASCRIPT TIMESTAMPS (written by JavaScript alone)\n${timestamps}`)
    }
    await spike.copy({ text: parts.join('\n\n') })
    setCopied(everything ? 'Copied everything.' : 'Copied the summary.')
  }

  async function clear() {
    await spike.clearRecords()
    clearTimestamps()
    setClearing(false)
    await read()
  }

  return (
    <section className="tray" aria-labelledby="audio-spike-results">
      <h2 id="audio-spike-results">Results</h2>
      <p>
        <button type="button" onClick={() => attempt(read)}>
          Refresh
        </button>{' '}
        <button type="button" onClick={() => attempt(() => copy(false))}>
          Copy summary
        </button>{' '}
        <button type="button" onClick={() => attempt(() => copy(true))}>
          Copy everything
        </button>
      </p>
      <p role="status">{copied}</p>
      {unwritten && <p>{unwritten}</p>}
      {checks.toReversed().map((check) => (
        <div key={check.from}>
          <h3>{check.label}</h3>
          <ul>
            {describeCheck(check).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          <details>
            <summary>Every event ({check.events.length})</summary>
            <ul>
              {check.events.map((event, i) => (
                <li key={i} style={{ overflowWrap: 'anywhere' }}>
                  {describeRecord(event)}
                </li>
              ))}
            </ul>
          </details>
        </div>
      ))}
      {checks.length === 0 && <p>No check has been started.</p>}
      {clearing ? (
        <p>
          <button type="button" onClick={() => attempt(clear)}>
            Clear them all
          </button>{' '}
          <button type="button" onClick={() => setClearing(false)}>
            Keep them
          </button>
        </p>
      ) : (
        <button type="button" onClick={() => setClearing(true)}>
          Clear results
        </button>
      )}
    </section>
  )
}
