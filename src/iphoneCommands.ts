import type { Command, NativeAudioState } from './native/audio'
import type { NativeBridge } from './native/bridge'
import { overHttps, refusal } from './native/calls'
import type { PlayableEpisode, PlaybackLog } from './services'

/** Tells this page's commands from any other's. Not `crypto.randomUUID`, which needs a secure page. */
const PAGE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let commandsGiven = 0

/** The episode as native code is given it. Its artwork is for the lock screen. */
export const forNative = (episode: PlayableEpisode): PlayableEpisode => ({
  ...episode,
  enclosureUrl: overHttps(episode.enclosureUrl),
  artworkUrl: episode.artworkUrl && overHttps(episode.artworkUrl),
})

/**
 * Gives native code the player's commands, each with a name of its own, and
 * says which reports are from before the last one (`Command`).
 */
export function createCommands(
  audio: NativeBridge['audio'],
  log: PlaybackLog,
  heard: (report: NativeAudioState) => void,
) {
  /** The last command given, until one is not done: what native code reports then is taken as it comes. */
  let lastCommand: string | null = null

  /** Names the command that is about to be given. */
  function next() {
    const command = `${PAGE}-${++commandsGiven}`
    lastCommand = command
    return command
  }

  /** Gives native code a command. Resolves to whether it has been taken up. */
  function send(name: string, call: (options: Command) => Promise<NativeAudioState>): Promise<boolean> {
    const command = next()
    return call({ command }).then(
      (report) => {
        heard(report)
        return true
      },
      (error: unknown) => {
        log.record(`native ${name} not done: ${refusal(error)}`)
        // No report will name it, so show what native code is really doing.
        if (lastCommand === command) {
          lastCommand = null
          audio.getState().then(heard, () => {})
        }
        return false
      },
    )
  }

  return {
    next,
    send,
    isOutdated: (report: NativeAudioState) => lastCommand !== null && report.command !== lastCommand,
  }
}

export type Send = ReturnType<typeof createCommands>['send']
