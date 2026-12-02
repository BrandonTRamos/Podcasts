import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'

const feedUrl = 'https://feeds.example.com/show.xml'
const transcriptUrl = 'https://cdn.example.com/show/ep2.vtt'

/** Subscribes to the example show, whose second episode has a WebVTT transcript, and returns that episode's ID. */
async function subscribed(files: Parameters<typeof fakeHttp>[0] = {}) {
  const http = fakeHttp({ [feedUrl]: fixture('show.xml'), ...files })
  const flow = feedHandlers()
  const { podcastId } = await flow.subscribeAndIngest(feedUrl)
  const episodes = flow.data.episodesOf(podcastId!)
  const withTranscript = episodes.find((episode) => episode.guid === 'example-show-ep-2')!.id
  const without = episodes.find((episode) => episode.guid === 'example-show-ep-1')!.id
  return { flow, http, podcastId: podcastId!, withTranscript, without }
}

describe('the transcript query', () => {
  it('answers with the cues in the transcript the episode’s feed points to', async () => {
    const { flow, withTranscript } = await subscribed({
      [transcriptUrl]: 'WEBVTT\n\n00:00:01.500 --> 00:00:04.000\n<v Ann>Welcome to the show.\n\n00:01:05.000 --> 00:01:08.000\n<v Bob>Thanks for having me.\n',
    })

    expect(await flow.transcript(withTranscript)).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 1.5, speaker: 'Ann', text: 'Welcome to the show.' },
        { startSeconds: 65, speaker: 'Bob', text: 'Thanks for having me.' },
      ],
    })
  })

  it('answers none without fetching anything when the episode has no transcript, or no longer exists', async () => {
    const { flow, http, podcastId, without, withTranscript } = await subscribed()
    const fetchedBefore = http.requested.length

    expect(await flow.transcript(without)).toEqual({ outcome: 'none', cues: [] })
    await flow.unsubscribe(podcastId)
    expect(await flow.transcript(withTranscript)).toEqual({ outcome: 'none', cues: [] })
    expect(await flow.transcript('no-such-episode')).toEqual({ outcome: 'none', cues: [] })
    expect(http.requested.length).toBe(fetchedBefore)
  })
})

/** A file in the Podcasting 2.0 JSON transcript format, of these segments. */
const jsonFile = (segments: unknown[]) => JSON.stringify({ version: '1.0.0', segments })

/** What the query answers for an episode whose transcript is this file, which its feed calls `kind`. */
async function read(file: string, kind: 'json' | 'webvtt' | 'srt' | 'text' = 'webvtt') {
  const { flow, withTranscript } = await subscribed({ [transcriptUrl]: file })
  const episode = (await flow.data.store.getEpisode(withTranscript))!
  await flow.data.store.updateEpisode({ ...episode, transcriptKind: kind })
  return flow.transcript(withTranscript)
}

describe('reading a JSON transcript', () => {
  it('reads each segment’s start, speaker and body', async () => {
    const file = jsonFile([
      { speaker: 'Ann', startTime: 0.5, endTime: 3, body: 'Welcome to the show.' },
      { speaker: 'Bob', startTime: 3.25, endTime: 5, body: 'Glad to be here.' },
      { startTime: 6, endTime: 9, body: 'Nobody said this.' },
    ])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0.5, speaker: 'Ann', text: 'Welcome to the show.' },
        { startSeconds: 3.25, speaker: 'Bob', text: 'Glad to be here.' },
        { startSeconds: 6, text: 'Nobody said this.' },
      ],
    })
  })

  it('reads a start written as a number in a string, as some hosts write them', async () => {
    const file = jsonFile([
      { speaker: 'Ann', startTime: '0.0', body: 'One.' },
      { speaker: 'Bob', startTime: '8.559999', body: 'Two.' },
    ])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0, speaker: 'Ann', text: 'One.' },
        { startSeconds: 8.559999, speaker: 'Bob', text: 'Two.' },
      ],
    })
  })

  it('keeps a segment with a bad start without it, and drops one with no text', async () => {
    const file = jsonFile([
      { speaker: 'Ann', startTime: -1, body: 'Negative.' },
      { speaker: 'Bob', startTime: 'soon', body: 'Not a number.' },
      { speaker: 'Cat', body: 'No start.' },
      { speaker: 'Dan', startTime: 4, body: '   ' },
      { speaker: 'Eve', startTime: 5 },
      { speaker: 'Fay', startTime: 6, body: 42 },
      'not a segment',
      null,
      { speaker: 'Gus', startTime: 0, body: 'Zero.' },
    ])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: null, speaker: 'Ann', text: 'Negative.' },
        { startSeconds: null, speaker: 'Bob', text: 'Not a number.' },
        { startSeconds: null, speaker: 'Cat', text: 'No start.' },
        { startSeconds: 0, speaker: 'Gus', text: 'Zero.' },
      ],
    })
  })

  it('treats its text as plain text, markup and all', async () => {
    const file = jsonFile([{ speaker: '<b>Ann</b>', startTime: 0, body: '<script>alert(1)</script> &amp; more' }])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [{ startSeconds: 0, speaker: '<b>Ann</b>', text: '<script>alert(1)</script> &amp; more' }],
    })
  })
})

describe('reading a file as what it is', () => {
  const webVtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Ann>From WebVTT.\n'
  const json = jsonFile([{ speaker: 'Ann', startTime: 1, body: 'From JSON.' }])

  it.each(['json', 'webvtt', 'srt', 'text'] as const)('reads WebVTT that its feed calls %s', async (kind) => {
    expect(await read(webVtt, kind)).toEqual({ outcome: 'found', cues: [{ startSeconds: 1, speaker: 'Ann', text: 'From WebVTT.' }] })
  })

  it.each(['json', 'webvtt', 'srt', 'text'] as const)('reads JSON that its feed calls %s', async (kind) => {
    expect(await read(json, kind)).toEqual({ outcome: 'found', cues: [{ startSeconds: 1, speaker: 'Ann', text: 'From JSON.' }] })
  })

  const srt = '1\n00:00:01,000 --> 00:00:02,000\nFrom SRT.\n'
  const text = 'From plain text.'

  it.each(['json', 'webvtt', 'srt', 'text'] as const)('reads SRT that its feed calls %s', async (kind) => {
    expect(await read(srt, kind)).toEqual({ outcome: 'found', cues: [{ startSeconds: 1, text: 'From SRT.' }] })
  })

  it.each(['json', 'webvtt', 'srt', 'text'] as const)('reads plain text that its feed calls %s', async (kind) => {
    expect(await read(text, kind)).toEqual({ outcome: 'found', cues: [{ startSeconds: null, text: 'From plain text.' }] })
  })

  it('reads WebVTT that lost its header by its timing lines', async () => {
    const file = '00:00:01.000 --> 00:00:02.000\nNo header.\n'

    expect(await read(file, 'webvtt')).toEqual({ outcome: 'found', cues: [{ startSeconds: 1, text: 'No header.' }] })
  })

  it.each([
    ['a web page', '<!DOCTYPE html>\n<html><head><title>Not Found</title></head><body><h1>404</h1></body></html>'],
    ['a web page with no doctype', '\uFEFF  <html lang="en"><body>Gone</body></html>'],
    ['an XML error', '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>NoSuchKey</Code></Error>'],
    ['JSON without segments', JSON.stringify({ version: '1.0.0', text: 'Nothing here.' })],
    ['JSON that is a list', JSON.stringify([{ startTime: 0, body: 'Hi.' }])],
  ])('answers none for %s, which is plainly not a transcript, whatever its feed calls it', async (_case, file) => {
    for (const kind of ['json', 'webvtt', 'srt', 'text'] as const) {
      expect(await read(file, kind)).toEqual({ outcome: 'none', cues: [] })
    }
  })

  it.each([
    ['empty', ''],
    ['only blank lines and spaces', '\uFEFF\n \r\n\t\n\n'],
  ])('answers none for a file that is %s, whatever its feed calls it', async (_case, file) => {
    for (const kind of ['json', 'webvtt', 'srt', 'text'] as const) {
      expect(await read(file, kind)).toEqual({ outcome: 'none', cues: [] })
    }
  })
})

describe('reading a plain text transcript', () => {
  it('reads one cue for each paragraph, with no time and no speaker, and doesn’t join them', async () => {
    const file = [
      'Welcome to the show. This paragraph',
      'runs over two lines.',
      '',
      '',
      'Ann: a second, short one',
      '   ',
      'A third, with <b>markup</b> &amp; all, kept as text.',
    ].join('\r\n')

    expect(await read(file, 'text')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: null, text: 'Welcome to the show. This paragraph runs over two lines.' },
        { startSeconds: null, text: 'Ann: a second, short one' },
        { startSeconds: null, text: 'A third, with <b>markup</b> &amp; all, kept as text.' },
      ],
    })
  })
})

describe('reading an SRT transcript', () => {
  it('reads each block’s start and text, with its formatting tags removed', async () => {
    const file = [
      '1',
      '00:00:01,500 --> 00:00:04,000',
      '<i>Welcome</i> to the <font color="#ffff00">show</font>.',
      '',
      '2',
      '00:01:05,000 --> 00:01:08,000',
      '{\\an8}<b>Thanks</b> for',
      'having me.',
      '',
    ].join('\r\n')

    expect(await read(file, 'srt')).toEqual({
      outcome: 'found',
      cues: [{ startSeconds: 1.5, text: 'Welcome to the show. Thanks for having me.' }],
    })
  })

  it('reads hours past 99, a full stop for the comma, and blocks with no number', async () => {
    const file = [
      '00:00:01.360 --> 00:00:02.000',
      'A full stop.',
      '',
      '123:04:05,007 --> 123:04:06,000',
      'Hours past 99.',
      '',
      '7',
      '1:02:03,5 --> 1:02:04,0',
      'Fewer digits.',
      '',
    ].join('\n')

    expect(await read(file, 'srt')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 1.36, text: 'A full stop. Hours past 99. Fewer digits.' },
      ],
    })
  })

  it('keeps a block with a bad time without it, drops one with no text, and keeps text split by a blank line', async () => {
    const file = [
      '1',
      '00:61:00,000 --> 00:61:01,000',
      'Badly timed.',
      '',
      '2',
      '00:00:01,000 --> 00:00:02,000',
      'Timed,',
      '',
      'its text split by a blank line.',
      '',
      '3',
      '00:00:04,000 --> 00:00:05,000',
      '<i></i>',
      '',
      '4',
      '00:00:06,000 --> 00:00:07,000',
      'Timed again.',
      '',
    ].join('\n')

    expect(await read(file, 'srt')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: null, text: 'Badly timed.' },
        { startSeconds: 1, text: 'Timed, its text split by a blank line. Timed again.' },
      ],
    })
  })

  it('joins blocks into cues as the other timed formats are', async () => {
    const block = (n: number, text: string) => `${n}\n00:00:${String(n).padStart(2, '0')},000 --> 00:00:${String(n + 1).padStart(2, '0')},000\n${text}\n`
    const sentence = (letter: string) => `${letter.repeat(119)}.`
    const file = [block(1, sentence('a')), block(2, sentence('b')), block(3, sentence('c'))].join('\n')

    expect(await read(file, 'srt')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 1, text: `${sentence('a')} ${sentence('b')}` },
        { startSeconds: 3, text: sentence('c') },
      ],
    })
  })

  it('treats its text as plain text: character references are left as written', async () => {
    const file = '1\n00:00:00,000 --> 00:00:01,000\nTom &amp; Jerry <script>alert(1)</script>&lt;b&gt;\n'

    expect(await read(file, 'srt')).toEqual({
      outcome: 'found',
      cues: [{ startSeconds: 0, text: 'Tom &amp; Jerry alert(1)&lt;b&gt;' }],
    })
  })

  it.each([
    ['only empty blocks', '1\n00:00:01,000 --> 00:00:02,000\n\n2\n00:00:02,000 --> 00:00:03,000\n<i> </i>\n'],
  ])('answers none for a file with %s', async (_case, file) => {
    expect(await read(file, 'srt')).toEqual({ outcome: 'none', cues: [] })
  })
})

describe('reading a WebVTT transcript', () => {
  it('reads each cue’s start and text, skipping its header, identifiers, notes, styles and regions', async () => {
    const file = [
      'WEBVTT - Episode 2',
      'Kind: captions',
      '',
      'NOTE Made by hand',
      '',
      'STYLE',
      '::cue { color: red }',
      '',
      'REGION',
      'id:left width:40%',
      '',
      '1',
      '00:00:00.000 --> 00:00:02.000 align:start',
      'First line',
      'and its second.',
      '',
      'NOTE',
      'A note over',
      'two lines.',
      '',
      'intro-2',
      '0:00:02.500 --> 0:00:04.000',
      'Hours in one digit.',
      '',
      '01:02.250 --> 01:05.000',
      'No hours at all.',
      '',
    ].join('\r\n')

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0, text: 'First line and its second. Hours in one digit. No hours at all.' },
      ],
    })
  })

  it('reads a start exactly to the thousandth of a second', async () => {
    const file = 'WEBVTT\n\n00:00:01.360 --> 00:00:02.000\n<v Ann>One.\n\n02:03:04.070 --> 02:03:05.000\n<v Bob>Two.\n'

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 1.36, speaker: 'Ann', text: 'One.' },
        { startSeconds: 7384.07, speaker: 'Bob', text: 'Two.' },
      ],
    })
  })

  it('takes the speaker from a voice tag, and keeps it for the cues after without one', async () => {
    const file = [
      'WEBVTT',
      '',
      '00:00:00.000 --> 00:00:02.000',
      '<v Ann>I can’t do this.',
      '',
      '00:00:02.000 --> 00:00:03.000',
      'Not today.',
      '',
      '00:00:03.000 --> 00:00:04.000',
      '<v.loud Bob Smith>Yes you can.</v>',
      '',
    ].join('\n')

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0, speaker: 'Ann', text: 'I can’t do this. Not today.' },
        { startSeconds: 3, speaker: 'Bob Smith', text: 'Yes you can.' },
      ],
    })
  })

  it('removes every other tag and inline timestamp, and reads character references as characters', async () => {
    const file = [
      'WEBVTT',
      '',
      '00:00:00.000 --> 00:00:05.000',
      '<v Ann &amp; Co>Tom <i>&amp;</i> <b.big>Jerry</b> <00:00:01.000><c.yellow>said</c> &lt;hi&gt;&nbsp;&#169; &#x1F600; &rlm;&copy; &bogus;',
      '<ruby>漢<rt>kan</rt></ruby>',
      '',
    ].join('\n')

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [{ startSeconds: 0, speaker: 'Ann & Co', text: 'Tom & Jerry said <hi> © 😀 ‏© &bogus; 漢kan' }],
    })
  })

  it('keeps markup that its references spell out as text', async () => {
    const file = 'WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n&lt;script&gt;alert(1)&lt;/script&gt; <img src=x onerror=alert(1)>Hello\n'

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [{ startSeconds: 0, text: '<script>alert(1)</script> Hello' }],
    })
  })

  it('keeps a cue with a bad time without it, and drops one with no text', async () => {
    const file = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:02.000',
      '<v Ann>Timed.',
      '',
      'aa:bb:cc.ddd --> 00:00:03.000',
      '<v Bob>Badly timed.',
      '',
      '00:00:04.000 --> 00:00:05.000',
      '<v Cat><i></i>',
      '',
      '00:00:06.000 --> 00:00:07.000',
      '',
    ].join('\n')

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 1, speaker: 'Ann', text: 'Timed.' },
        { startSeconds: null, speaker: 'Bob', text: 'Badly timed.' },
      ],
    })
  })

  it.each([
    ['nothing but its header', 'WEBVTT\n'],
    ['only notes', 'WEBVTT\n\nNOTE nothing to see\n'],
    ['only empty cues', 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Ann>\n'],
  ])('answers none for a file with %s', async (_case, file) => {
    expect(await read(file)).toEqual({ outcome: 'none', cues: [] })
  })
})

describe('joining passages into cues', () => {
  /** A sentence of exactly `length` characters, ending in a full stop. */
  const sentence = (length: number, letter = 'a') => `${letter.repeat(length - 1)}.`
  /** A run of words with no sentence end, exactly `length` characters. */
  const words = (length: number, letter = 'w') => letter.repeat(length)
  const segment = (startTime: number, body: string, speaker = 'Ann') => ({ speaker, startTime, body })

  it('joins words from one speaker into one cue, which takes the first one’s start', async () => {
    const file = jsonFile([
      segment(0.08, 'Hey'),
      segment(0.32, ' '),
      segment(0.4, 'Jordan.'),
      segment(1.36, 'Hey.', 'Jordan'),
      segment(3.6, 'I’ve'),
      segment(4.0, 'just'),
      segment(4.24, 'started.'),
    ])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0.08, speaker: 'Ann', text: 'Hey Jordan.' },
        { startSeconds: 1.36, speaker: 'Jordan', text: 'Hey.' },
        { startSeconds: 3.6, speaker: 'Ann', text: 'I’ve just started.' },
      ],
    })
  })

  it('ends a cue at the first sentence end once it has 200 characters', async () => {
    const file = jsonFile([
      segment(0, sentence(150, 'a')),
      segment(10, sentence(48, 'b')),
      segment(20, words(10, 'c')),
      segment(30, sentence(10, 'd')),
      segment(40, sentence(10, 'e')),
    ])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0, speaker: 'Ann', text: `${sentence(150, 'a')} ${sentence(48, 'b')} ${words(10, 'c')} ${sentence(10, 'd')}` },
        { startSeconds: 40, speaker: 'Ann', text: sentence(10, 'e') },
      ],
    })
  })

  it('ends a cue before it would pass 500 characters, wherever the sentence is', async () => {
    const file = jsonFile([segment(0, words(300, 'a')), segment(10, words(199, 'b')), segment(20, words(1, 'c')), segment(30, words(600, 'd'))])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: 0, speaker: 'Ann', text: `${words(300, 'a')} ${words(199, 'b')}` },
        { startSeconds: 20, speaker: 'Ann', text: words(1, 'c') },
        { startSeconds: 30, speaker: 'Ann', text: words(600, 'd') },
      ],
    })
  })

  it('starts a new cue at a timed passage after one with no time, so no good time is lost', async () => {
    const untimed = (body: string) => ({ speaker: 'Ann', startTime: 'soon', body })
    const file = jsonFile([untimed('Untimed.'), segment(5, 'Timed.'), untimed('Untimed again.')])

    expect(await read(file, 'json')).toEqual({
      outcome: 'found',
      cues: [
        { startSeconds: null, speaker: 'Ann', text: 'Untimed.' },
        { startSeconds: 5, speaker: 'Ann', text: 'Timed. Untimed again.' },
      ],
    })
  })

  it('joins WebVTT caption lines the same way', async () => {
    const file = [
      'WEBVTT',
      '',
      '00:00:00.880 --> 00:00:04.640',
      ' From our free daily newsletter, the latest with',
      '',
      '00:00:04.640 --> 00:00:05.740',
      ' David.',
      '',
    ].join('\n')

    expect(await read(file)).toEqual({
      outcome: 'found',
      cues: [{ startSeconds: 0.88, text: 'From our free daily newsletter, the latest with David.' }],
    })
  })

  it.each([
    ['no segments', jsonFile([])],
    ['only empty segments', jsonFile([segment(0, ' '), segment(1, '')])],
  ])('answers none for a JSON file with %s', async (_case, file) => {
    expect(await read(file, 'json')).toEqual({ outcome: 'none', cues: [] })
  })
})

describe('fetching a transcript', () => {
  const MB = 1024 * 1024
  const oneCue = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<v Ann>Hello.\n'
  /** The transcript, padded with blank lines to this many bytes. */
  const fileOf = (bytes: number) => oneCue.padEnd(bytes, '\n')
  const unavailable = { outcome: 'unavailable', cues: [] }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a file of up to 10 MB', async () => {
    const { flow, withTranscript } = await subscribed({ [transcriptUrl]: fileOf(10 * MB) })

    expect(await flow.transcript(withTranscript)).toMatchObject({ outcome: 'found' })
  })

  it.each([
    ['SRT', '1\n00:00:00,000 --> 00:00:01,000\nHello.\n'],
    ['plain text', 'Hello.\n'],
  ])('reads %s of up to 10 MB, and answers unavailable when its cues come to more than 1 MB', async (_case, file) => {
    const { flow, withTranscript } = await subscribed({ [transcriptUrl]: file.padEnd(10 * MB, '\n') })
    expect(await flow.transcript(withTranscript)).toMatchObject({ outcome: 'found' })

    // Paragraphs or blocks of 400 characters, each a cue of its own.
    const sentence = `${'x'.repeat(399)}.`
    const blocks = (count: number) => Array.from({ length: count }, (_, i) => file.replace('Hello.', sentence).replace('00:00:00', `00:00:${String(i % 60).padStart(2, '0')}`)).join('\n')
    const under = await subscribed({ [transcriptUrl]: blocks(2300) })
    expect(await under.flow.transcript(under.withTranscript)).toMatchObject({ outcome: 'found' })
    const over = await subscribed({ [transcriptUrl]: blocks(2700) })
    expect(await over.flow.transcript(over.withTranscript)).toEqual(unavailable)
  })

  it('answers unavailable for a file whose stated length is over 10 MB', async () => {
    const { flow, withTranscript } = await subscribed({
      [transcriptUrl]: { body: oneCue, headers: { 'Content-Length': String(10 * MB + 1) } },
    })

    expect(await flow.transcript(withTranscript)).toEqual(unavailable)
  })

  it('answers unavailable for a file that runs past 10 MB as it is read', async () => {
    const { flow, withTranscript } = await subscribed({ [transcriptUrl]: fileOf(10 * MB + 1) })

    expect(await flow.transcript(withTranscript)).toEqual(unavailable)
  })

  it('answers unavailable for a transcript whose cues come to more than 1 MB, and reads one just under', async () => {
    // Cues of 400 characters each, with the JSON that carries them: ~430 bytes.
    const cues = (count: number) =>
      jsonFile(Array.from({ length: count }, (_, i) => ({ speaker: i % 2 ? 'Ann' : 'Bob', startTime: i, body: 'x'.repeat(400) })))
    const { flow, withTranscript } = await subscribed({ [transcriptUrl]: cues(2300) })
    expect(await flow.transcript(withTranscript)).toMatchObject({ outcome: 'found' })

    const over = await subscribed({ [transcriptUrl]: cues(2500) })
    expect(await over.flow.transcript(over.withTranscript)).toEqual(unavailable)
  })

  it.each([
    ['never answers', { hangs: true }],
    ['stops part way through the file', { body: 'WEBVTT\n\n00:00', stalls: true }],
  ])('answers unavailable after 10 seconds when the server %s', async (_case, response) => {
    const { flow, withTranscript } = await subscribed({ [transcriptUrl]: response })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    let answer: unknown = 'waiting'
    void flow.transcript(withTranscript).then((result) => (answer = result))
    await vi.advanceTimersByTimeAsync(9_999)
    expect(answer).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)

    expect(answer).toEqual(unavailable)
  })

  it.each([
    ['the server can’t be reached', undefined],
    ['the server answers with an error', { status: 404, body: oneCue }],
  ])('answers unavailable when %s', async (_case, response) => {
    const { flow, withTranscript } = await subscribed(response ? { [transcriptUrl]: response } : {})

    expect(await flow.transcript(withTranscript)).toEqual(unavailable)
  })

  it('fetches only an http or https address', async () => {
    const { flow, http, withTranscript } = await subscribed()
    const episode = (await flow.data.store.getEpisode(withTranscript))!
    await flow.data.store.updateEpisode({ ...episode, transcriptUrl: 'file:///etc/passwd' })
    const fetchedBefore = http.requested.length

    expect(await flow.transcript(withTranscript)).toEqual({ outcome: 'none', cues: [] })
    expect(http.requested.length).toBe(fetchedBefore)
  })
})
