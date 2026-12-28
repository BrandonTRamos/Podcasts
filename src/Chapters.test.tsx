import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { chapterIndexAt, nextChapterStart, parseChapters, previousChapterStart } from './chapters'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { failFile, loadLength, playback, playTo } from './test/nativePlayback'
import { openLibrary, plays, seekGaps } from './test/ui'
import { owner, episode } from './test/shows'

const show = { title: 'The Example Show', author: 'Example Media' }

const chapterNotes =
  '<p>This week, open podcasts.</p><p>Chapters:</p>' +
  '<ul><li>00:00 Intro</li><li>(05:30) - Why RSS still wins</li><li>12:00 Local AI</li><li>2:05:00 Past the end</li></ul>'

/**
 * Signs in to a library holding one episode with these show notes, plays it,
 * and opens now playing. The feed gives its length, and the file's arrives,
 * unless told otherwise.
 */
async function playWithNotes(
  showNotes: string | null,
  { feedLength = 3600, fileLoads = true }: { feedLength?: number | null; fileLoads?: boolean } = {},
) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(podcastId, [{ ...episode, durationSeconds: feedLength, showNotes }])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await user.click(await screen.findByRole('button', { name: plays(episode.title) }))
  const miniPlayer = screen.getByRole('region', { name: 'Mini player' })
  await user.click(within(miniPlayer).getByRole('button', { name: new RegExp(episode.title) }))
  if (fileLoads) await loadLength(native, 3600)
  return { native, user }
}

describe('chapters in now playing', () => {
  it('shows the chapter playing, and steps between chapters', async () => {
    const { native, user } = await playWithNotes(chapterNotes)

    expect(await screen.findByText('Intro')).toBeInTheDocument()
    expect(screen.getByText('1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous chapter' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Next chapter' }))
    expect(playback(native).position).toBe(330)
    expect(screen.getByText('Why RSS still wins')).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next chapter' }))
    expect(playback(native).position).toBe(720)
    // The chapter past the file's end is left out, so this is the last.
    expect(screen.getByText('3 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next chapter' })).toBeDisabled()

    // A minute in, back returns to this chapter's start; right at it, to the one before.
    await playTo(native, 780)
    await user.click(screen.getByRole('button', { name: 'Previous chapter' }))
    expect(playback(native).position).toBe(720)
    await user.click(screen.getByRole('button', { name: 'Previous chapter' }))
    expect(playback(native).position).toBe(330)
  })

  it('marks where each chapter starts on the seek bar', async () => {
    await playWithNotes(chapterNotes)
    await screen.findByText('Intro')

    expect(seekGaps()).toEqual([330 / 3600, 720 / 3600])
  })

  it('shows no chapters when the notes list none', async () => {
    await playWithNotes('<p>Recorded at 10:30 in the morning.</p>')
    await screen.findByRole('slider', { name: 'Seek' })

    expect(screen.queryByRole('button', { name: 'Next chapter' })).not.toBeInTheDocument()
    expect(seekGaps()).toEqual([])
  })
})

describe('the list of chapters', () => {
  it('opens from the chapter playing, with every chapter, its start and its length', async () => {
    const { user } = await playWithNotes(chapterNotes)

    await user.click(await screen.findByRole('button', { name: 'Chapter 1 of 3: Intro. Show all chapters' }))

    const dialog = screen.getByRole('dialog', { name: 'Chapters' })
    const rows = within(within(dialog).getByRole('list')).getAllByRole('button')
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Intro, starts at 0:00, 6 min long',
      'Why RSS still wins, starts at 5:30, 7 min long',
      'Local AI, starts at 12:00, 48 min long',
    ])
    expect(within(rows[1]).getByText('Why RSS still wins')).toBeInTheDocument()
    expect(within(rows[1]).getByText('5:30 · 7 min')).toBeInTheDocument()
  })

  it('goes to the start of the chapter chosen and closes, playing on', async () => {
    const { native, user } = await playWithNotes(chapterNotes)
    expect(playback(native).playing).toBe(true)

    await user.click(await screen.findByRole('button', { name: /^Chapter 1 of 3: Intro/ }))
    await user.click(screen.getByRole('button', { name: /^Local AI, starts at 12:00/ }))

    expect(playback(native).position).toBe(720)
    expect(playback(native).playing).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'Chapters' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Chapter 3 of 3: Local AI. Show all chapters' })).toHaveFocus()
  })

  it('leaves a paused episode paused', async () => {
    const { native, user } = await playWithNotes(chapterNotes)
    await user.click(screen.getByRole('button', { name: 'Pause' }))

    await user.click(await screen.findByRole('button', { name: /^Chapter 1 of 3: Intro/ }))
    await user.click(screen.getByRole('button', { name: /^Why RSS still wins, starts at 5:30/ }))

    expect(playback(native).position).toBe(330)
    expect(playback(native).playing).toBe(false)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('closes without going anywhere by Close, Escape or a tap outside it', async () => {
    const { native, user } = await playWithNotes(chapterNotes)
    await playTo(native, 100)
    const title = await screen.findByRole('button', { name: /^Chapter 1 of 3: Intro/ })

    await user.click(title)
    await user.click(within(screen.getByRole('dialog', { name: 'Chapters' })).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(title).toHaveFocus()

    await user.click(title)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(title)
    await user.click(screen.getByRole('dialog', { name: 'Chapters' }).parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    expect(playback(native).position).toBe(100)
  })

  it('marks the chapter playing, and opens on it', async () => {
    const { native, user } = await playWithNotes(chapterNotes)
    await playTo(native, 400)

    await user.click(await screen.findByRole('button', { name: /^Chapter 2 of 3: Why RSS still wins/ }))

    const current = screen.getByRole('button', { current: true })
    expect(current).toHaveAccessibleName(/^Why RSS still wins, starts at 5:30/)
    expect(current).toHaveFocus()
  })

  it('opens from the count of chapters before the first, with none marked', async () => {
    const notes = '<ul><li>01:00 Cold open</li><li>05:30 Why RSS still wins</li></ul>'
    const { user } = await playWithNotes(notes)

    await user.click(await screen.findByRole('button', { name: '2 chapters. Show all chapters' }))

    const dialog = screen.getByRole('dialog', { name: 'Chapters' })
    expect(within(dialog).getAllByRole('button', { name: /starts at/ })).toHaveLength(2)
    expect(within(dialog).queryByRole('button', { current: true })).not.toBeInTheDocument()
  })

  it('lets no chapter be chosen while the file has failed', async () => {
    const { native, user } = await playWithNotes(chapterNotes, { fileLoads: false })
    await failFile(native)
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: /^Chapter 1 of 3: Intro/ }))

    for (const row of within(screen.getByRole('dialog', { name: 'Chapters' })).getAllByRole('button', { name: /starts at/ })) {
      expect(row).toBeDisabled()
    }
  })

  it("follows the chapters in use as they change, and gives the last no length until the file's is known", async () => {
    const { native, user } = await playWithNotes(chapterNotes, { feedLength: null, fileLoads: false })

    await user.click(await screen.findByRole('button', { name: /^Chapter 1 of 4: Intro/ }))
    const dialog = screen.getByRole('dialog', { name: 'Chapters' })
    expect(within(dialog).getAllByRole('button', { name: /starts at/ }).map((row) => row.getAttribute('aria-label'))).toEqual([
      'Intro, starts at 0:00, 6 min long',
      'Why RSS still wins, starts at 5:30, 7 min long',
      'Local AI, starts at 12:00, 1 hr 53 min long',
      'Past the end, starts at 2:05:00',
    ])

    // The file turns out shorter than the last chapter's start, which is left out.
    await loadLength(native, 3600)
    expect(within(dialog).getAllByRole('button', { name: /starts at/ }).map((row) => row.getAttribute('aria-label'))).toEqual([
      'Intro, starts at 0:00, 6 min long',
      'Why RSS still wins, starts at 5:30, 7 min long',
      'Local AI, starts at 12:00, 48 min long',
    ])
  })
})

describe('finding chapters in show notes', () => {
  it('reads lines that start with a timestamp, in the forms feeds write them', () => {
    expect(
      parseChapters('00:00 Intro\n- (1:30) Bullet\n[1:02:03] - Bracketed\n3. 1:10:00 | Numbered\n1:20:00\n'),
    ).toEqual([
      { start: 0, title: 'Intro' },
      { start: 90, title: 'Bullet' },
      { start: 3723, title: 'Bracketed' },
      { start: 4200, title: 'Numbered' },
      { start: 4800, title: 'Chapter 5' },
    ])
  })

  it('reads lines that end with a timestamp when none start with one', () => {
    expect(parseChapters('<p>Intro (00:00)<br>Interview – 14:22<br>Wrap up [58:01]</p>')).toEqual([
      { start: 0, title: 'Intro' },
      { start: 862, title: 'Interview' },
      { start: 3481, title: 'Wrap up' },
    ])
  })

  it('reads table rows and decodes entities', () => {
    expect(parseChapters('<table><tr><td>00:00</td><td>Q&amp;A</td></tr><tr><td>05:30</td><td>Links</td></tr></table>')).toEqual([
      { start: 0, title: 'Q&A' },
      { start: 330, title: 'Links' },
    ])
  })

  it('finds none in a single timestamp, prose, or times out of order', () => {
    expect(parseChapters(null)).toEqual([])
    expect(parseChapters('05:00 The only one')).toEqual([])
    expect(parseChapters('We met at 10:30 and left at 11:45.')).toEqual([])
    expect(parseChapters('10:00 Later\n05:00 Earlier')).toEqual([])
  })

  it('finds the current chapter near either end of a long book without scanning all earlier chapters', () => {
    let reads = 0
    const chapters = Array.from({ length: 2048 }, (_, index) => ({
      get start() { reads++; return index + 0.25 },
      title: String(index),
    }))
    for (const position of [0, 0.25, 400, 2047.249, 2047.25, 3000]) {
      reads = 0
      expect(chapterIndexAt(chapters, position)).toBe(Math.min(2047, Math.floor(position - 0.25)))
      expect(reads).toBeLessThanOrEqual(12)
    }
  })

  it('finds where to step to from a position', () => {
    const chapters = [
      { start: 60, title: 'One' },
      { start: 300, title: 'Two' },
    ]
    expect(chapterIndexAt(chapters, 30)).toBe(-1)
    expect(chapterIndexAt(chapters, 60)).toBe(0)
    expect(chapterIndexAt(chapters, 400)).toBe(1)
    expect(nextChapterStart(chapters, 30)).toBe(60)
    expect(nextChapterStart(chapters, 400)).toBeNull()
    expect(previousChapterStart(chapters, 30)).toBeNull()
    expect(previousChapterStart(chapters, 302)).toBe(60)
    expect(previousChapterStart(chapters, 400)).toBe(300)
  })
})
