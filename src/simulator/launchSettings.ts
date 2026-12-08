/** How a UI test started the app in the simulator (docs/iphone/simulator.md). */
export interface LaunchSettings {
  /** The stand-in library to start from, by name (`src/test/standInBackend.ts`). */
  library: string
  /** Where the runner's audio server is, if the flow named it. */
  audioServer: string | null
}

/**
 * The launch settings that the simulator-only Swift put on the page as
 * `tincanLaunch`, before the page loaded (`SimulatorLaunch.swift`). Throws if
 * it put none: the simulator's build is only ever started by a flow, which
 * gives them through `Screen.launch`.
 */
export function launchSettings(page: { tincanLaunch?: unknown }): LaunchSettings {
  const given = page.tincanLaunch
  if (typeof given !== 'object' || given === null) {
    throw new Error('No launch settings: start the app from a flow, with Screen.launch')
  }
  const { library, audioServer } = given as Record<string, unknown>
  if (typeof library !== 'string') throw new Error('The launch settings name no library')
  return { library, audioServer: typeof audioServer === 'string' ? audioServer : null }
}
