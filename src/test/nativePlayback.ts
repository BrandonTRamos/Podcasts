import { act } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import type { FakeNativeBridge } from './fakeNativeBridge'
import { chooseAction } from './ui'

// Driving the iPhone app's playback and downloads through the stand-in native
// bridge, and reading back what native code has been told.

type User = ReturnType<typeof userEvent.setup>

/** Sound comes out of native audio, and the episode plays on to this position, its file's length now known if given. */
export async function playTo({ audio }: Pick<FakeNativeBridge, 'audio'>, position: number, duration?: number) {
  await act(async () => audio.playTo(position, duration))
}

/** Native code learns the length of the loaded file, as it does once the file is ready, before any sound. */
export async function loadLength({ audio }: Pick<FakeNativeBridge, 'audio'>, seconds: number) {
  await act(async () => audio.learnLength(seconds))
}

/** Native audio gives up on the loaded file. */
export async function failFile({ audio }: Pick<FakeNativeBridge, 'audio'>, error?: string) {
  await act(async () => audio.fail(error))
}

/** Asks for the episode in `row` to be downloaded, from its "More actions". */
export async function startDownload({ user }: { user: User }, row: HTMLElement) {
  await chooseAction(user, row, 'Download')
}

/** Downloads the episode titled `title`, in `row`, whole: native code stores it, of this many bytes. */
export async function download(app: { user: User; native: FakeNativeBridge }, title: string, row: HTMLElement, bytes?: number) {
  await startDownload(app, row)
  await act(async () => app.native.downloads.finish(title, bytes))
}

/**
 * What native audio has loaded and where it is, in the terms a web test used
 * for the audio element: the address it plays from (a stored copy's, if it
 * was given one), its place, whether it is playing or about to, and how many
 * times a file was loaded. With nothing loaded, the address is null.
 */
export function playback({ audio }: Pick<FakeNativeBridge, 'audio'>) {
  const { loaded } = audio
  return {
    address: loaded?.episode ? (audio.localCopy ?? loaded.episode.enclosureUrl) : null,
    position: loaded?.position ?? 0,
    playing: loaded?.status === 'playing' || loaded?.status === 'waiting',
    loads: audio.calls.filter((call) => call === 'load').length,
  }
}
