import { describe, expect, it } from 'vitest'
import { launchSettings } from './launchSettings'

// What a UI test asked for when it started the app in the simulator, as the
// simulator-only Swift hands it to the page before it loads
// (docs/iphone/simulator.md).

describe('the launch settings', () => {
  it('are the library and the audio server that the flow named', () => {
    const page = { tincanLaunch: { library: 'one show', audioServer: 'http://127.0.0.1:8765' } }
    expect(launchSettings(page)).toEqual({ library: 'one show', audioServer: 'http://127.0.0.1:8765' })
  })

  it('have no audio server if the flow named none', () => {
    expect(launchSettings({ tincanLaunch: { library: 'empty' } })).toEqual({ library: 'empty', audioServer: null })
  })

  it('stop the page if native code handed none, saying how a flow gives them', () => {
    expect(() => launchSettings({})).toThrow(/launch settings/)
    expect(() => launchSettings({ tincanLaunch: { audioServer: 'http://127.0.0.1:8765' } })).toThrow(/library/)
  })
})
