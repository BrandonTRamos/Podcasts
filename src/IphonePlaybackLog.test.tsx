import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { LOG_LINES } from './playbackLog'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { setIphoneVisibility } from './test/ui'

// The iPhone app's playback log, over a fake of its native code.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

async function signedIn() {
  return launch(fakeDataApi())
}

/** What the log says, without when it says that it was. */
const said = (lines: string[]) => lines.map((line) => line.slice(19))

/** Launches the app, or loads its page again, and opens Settings. */
async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Settings' }))
  return { data, native, device, log: services.device.playbackLog, user, unmount }
}

/** The log as it is copied from Settings. */
async function copied(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Copy playback log' }))
  await screen.findByText(/^Copied \d+ lines?\.$/)
  return (await navigator.clipboard.readText()).split('\n')
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

/** JavaScript's clock reads this, and goes on from there. Only the clock is faked. */
function clock(at: string) {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(at) })
}

const fromNative = (lines: string[]) => lines.filter((line) => line.includes(' native '))

it('reports a rejected ad skipping setting without copying the bridge error', async () => {
  const native = new FakeNativeBridge()
  native.audio.refuseNext('setAutomaticAdSkipping')
  const { user } = await launch(fakeDataApi(), native)
  const lines = said(await copied(user))
  expect(lines.filter(line => line.includes('setAutomaticAdSkipping'))).toEqual([
    'native setAutomaticAdSkipping rejected ep=none',
  ])
  expect(lines.join('\n')).not.toMatch(/media\.example\.com|UNAVAILABLE/)
})

describe('lines that native code writes', () => {
  it('are copied from Settings in order, each with when it happened and its episode', async () => {
    const { native, user } = await signedIn()

    await act(async () => {
      native.log.write('launch build=6.1', '2026-11-29T08:00:00.000Z')
      native.log.write('playing t=600.0', '2026-11-29T08:00:05.250Z', 'show-1:abc123')
    })

    expect(fromNative(await copied(user))).toEqual([
      '11-29T08:00:00.000 native launch build=6.1 ep=none',
      '11-29T08:00:05.250 native playing t=600.0 ep=show-1:abc123',
    ])
  })

  it('while JavaScript was stopped are there on its return, in order among its own', async () => {
    clock('2026-11-29T08:00:00.000Z')
    const { native, log, user } = await signedIn()
    log.record('before the lock')
    await setIphoneVisibility({ native }, 'hidden')
    native.log.write('app to background', '2026-11-29T08:00:01.000Z', 'show-1:abc123')
    native.log.write('stalled', '2026-11-29T08:01:00.000Z', 'show-1:abc123')
    native.log.write('app to foreground', '2026-11-29T08:02:00.000Z', 'show-1:abc123')
    clock('2026-11-29T08:02:00.500Z')
    log.record('after the lock')
    expect(fromNative(await copied(user))).toEqual([])

    await setIphoneVisibility({ native }, 'visible')

    expect((await copied(user)).slice(-5)).toEqual([
      '11-29T08:00:00.000 before the lock ep=none',
      '11-29T08:00:01.000 native app to background ep=show-1:abc123',
      '11-29T08:01:00.000 native stalled ep=show-1:abc123',
      '11-29T08:02:00.000 native app to foreground ep=show-1:abc123',
      '11-29T08:02:00.500 after the lock ep=none',
    ])
  })
})

describe('a line that native code has written', () => {
  const at = '2026-11-29T08:00:00.000Z'

  it('is let go of once it is stored, and is still in the log after the page is loaded again', async () => {
    const app = await signedIn()
    await act(async () => app.native.log.write('stalled', at))
    expect(app.native.log.kept).toEqual([])
    app.unmount()

    const { user } = await launch(app.data, app.native, app.device)

    expect(fromNative(await copied(user))).toEqual(['11-29T08:00:00.000 native stalled ep=none'])
  })

  it('is in the log once, though the page ended before it could say that it had stored it', async () => {
    const app = await signedIn()
    app.native.log.loseStored(true)
    await act(async () => app.native.log.write('stalled', at))
    app.unmount()
    app.native.log.loseStored(false)
    app.native.log.write('recovered', '2026-11-29T08:00:04.000Z')

    const { native, user } = await launch(app.data, app.native, app.device)

    expect(fromNative(await copied(user))).toEqual([
      '11-29T08:00:00.000 native stalled ep=none',
      '11-29T08:00:04.000 native recovered ep=none',
    ])
    expect(native.log.kept).toEqual([])
  })

  it('is kept by native code until it could be stored, but is shown meanwhile', async () => {
    const app = await signedIn()
    const write = vi.spyOn(app.device.logText, 'write').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })

    await act(async () => app.native.log.write('stalled', at))

    const shown = ['11-29T08:00:00.000 native stalled ep=none']
    expect(fromNative(await copied(app.user))).toEqual(shown)
    expect(app.native.log.kept).toHaveLength(1)

    write.mockRestore()
    await setIphoneVisibility(app, 'visible')
    expect(fromNative(await copied(app.user))).toEqual(shown)
    expect(app.native.log.kept).toEqual([])
  })

  it('is taken later if it can’t be read yet', async () => {
    const { native, user } = await signedIn()
    native.log.unreadable(true)
    await act(async () => native.log.write('stalled', at))
    expect(fromNative(await copied(user))).toEqual([])

    native.log.unreadable(false)
    await setIphoneVisibility({ native }, 'visible')

    expect(fromNative(await copied(user))).toHaveLength(1)
  })

  it('is taken though native code has had to start its numbers again', async () => {
    const { native, user } = await signedIn()
    await act(async () => {
      native.log.write('stalled', at)
      native.log.write('recovered', at)
    })

    native.log.startAgain()
    await act(async () => native.log.write('launch', '2026-11-29T09:00:00.000Z'))

    expect(fromNative(await copied(user))).toHaveLength(3)
  })
})

describe('the log', () => {
  it('keeps its limit of lines, whoever wrote them, and lets go of the oldest', async () => {
    clock('2026-11-29T08:00:00.000Z')
    const { native, log, user } = await signedIn()
    log.record('the first of its own')
    await act(async () => {
      for (let i = 0; i < LOG_LINES; i++) native.log.write(`line ${i}`, '2026-11-29T08:00:01.000Z')
    })
    clock('2026-11-29T08:00:02.000Z')
    log.record('the last of its own')

    const lines = said(await copied(user))

    expect(lines).toHaveLength(LOG_LINES)
    expect(lines[0]).toBe('native line 1 ep=none')
    expect(lines.slice(-2)).toEqual([`native line ${LOG_LINES - 1} ep=none`, 'the last of its own ep=none'])
  })

  it('keeps native code’s order though the phone’s clock was put back', async () => {
    const { native, user } = await signedIn()

    await act(async () => {
      native.log.write('first', '2026-11-29T08:05:00.000Z')
      native.log.write('second', '2026-11-29T08:01:00.000Z')
      native.log.write('third', '2026-11-29T08:06:00.000Z')
    })

    expect(said(fromNative(await copied(user)))).toEqual(['first', 'second', 'third'].map((text) => `native ${text} ep=none`))
  })

  it('keeps its lines from before it had native code’s, with no address, email address or token in them', async () => {
    const device = new FakeDevice()
    // Made here, so that nothing like a token is written down.
    const token = ['header', 'payload', 'not-signed-token'].map((part) => btoa(`an example ${part}`).replaceAll('=', '')).join('.')
    // As builds before native code's log kept it: a list of lines, each stamped (from the year before, which they don't say) and naming its episode.
    device.logText.write(
      JSON.stringify([`12-31T23:59:00.000 player failed at 1.0: https://media.example.com/ep1.mp3?key=secret for owner@example.com with ${token} -1 ep=none`]),
    )
    clock('2026-01-01T08:00:00.000Z')

    const { native, user } = await launch(fakeDataApi(), new FakeNativeBridge(), device)
    await act(async () => native.log.write('launch', '2026-01-01T07:59:00.000Z'))

    expect((await copied(user)).slice(0, 2)).toEqual([
      '12-31T23:59:00.000 player failed at 1.0: [address] for [email] with [token] -1 ep=none',
      '01-01T07:59:00.000 native launch ep=none',
    ])
  })

  it('starts again if what was stored can’t be used, and carries on if nothing can be stored', async () => {
    for (const stored of ['{not json', '{}', 'null', '{"lines":[{"at":"now","text":1},{"at":1e99,"text":"never"}],"taken":4}']) {
      const device = new FakeDevice()
      device.logText.write(stored)
      vi.spyOn(device.logText, 'write').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError')
      })
      const { native, log, user, unmount } = await launch(fakeDataApi(), new FakeNativeBridge(), device)
      log.record('control play')
      await act(async () => native.log.write('stalled', '2026-11-29T08:00:00.000Z'))

      expect(said(await copied(user)).sort()).toEqual(
        ['control play ep=none', 'native stalled ep=none', 'screens not restored ep=none'],
      )
      unmount()
    }
  })

  it('doesn’t say that iOS closed the last run, which the screens can’t tell', async () => {
    const app = await signedIn()
    await setIphoneVisibility(app, 'hidden')
    app.unmount()
    Reflect.deleteProperty(document, 'visibilityState')

    const { user } = await launch(app.data, app.native, app.device)

    const lines = await copied(user)
    expect(said(lines)).toContain('screens restored as they were left ep=none')
    expect(lines.join()).not.toMatch(/iOS closed/)
  })
})
