import { Amplify } from 'aws-amplify'
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito'
import { amplifyAuth } from '../amplifyAuth'
import type { Backend } from '../iphoneAssembly'
import type { TextStore } from '../playbackLog'
import { FakeCognito, fakeOutputs } from './fakeCognito'
import { type FakeDataApi, fakeDataApi } from './fakes'

/** A square of one colour, as a PNG: artwork that is in the page, so showing it asks the network for nothing. */
const ARTWORK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR42mPQztmAFTEMLQkA0FlRwRk0+foAAAAASUVORK5CYII='

/**
 * The tones that the simulator tests' job makes on the runner, and its audio
 * server serves (`scripts/iphone/simulator-tests.sh`): each file's name, and
 * how many seconds long it is.
 */
const TONES = [
  { title: 'A minute of tone', file: 'tone-60s.m4a', seconds: 60, publishedAt: '2026-11-17T08:00:00.000Z' },
  { title: 'Ten seconds of tone', file: 'tone-10s.m4a', seconds: 10, publishedAt: '2026-11-10T08:00:00.000Z' },
  { title: 'Five seconds of tone', file: 'tone-5s.m4a', seconds: 5, publishedAt: '2026-11-03T08:00:00.000Z' },
]

/**
 * What the stand-in data service can start from, by name. Each fills an
 * empty one, and is given where the runner's audio server is, if the flow
 * named it. Artwork is inlined (`ARTWORK`). Add one for a flow that needs it.
 */
const libraries: Record<string, (data: FakeDataApi, audioServer: string | null) => void> = {
  empty() {},
  'one show'(data) {
    const showId = data.seedPodcast('https://feeds.example.com/show.xml', {
      title: 'The Example Show',
      author: 'Example Productions',
      artworkUrl: ARTWORK,
      description: 'A show made up for the simulator.',
    })
    data.ingest(showId, [
      { title: 'Episode 1: The Beginning', publishedAt: '2026-11-03T08:00:00.000Z', durationSeconds: 60 },
      { title: 'Episode 2: The Sequel', publishedAt: '2026-11-10T08:00:00.000Z', durationSeconds: 60 },
      { title: 'Episode 3: The Finale', publishedAt: '2026-11-12T08:00:00.000Z', durationSeconds: 60 },
    ])
  },
  /** One show whose episodes play: the tones on the runner's audio server, as long as each is. */
  tones(data, audioServer) {
    if (!audioServer) throw new Error('The library "tones" needs the audio server, which the launch settings didn\'t name')
    const showId = data.seedPodcast('https://feeds.example.com/tones.xml', {
      title: 'The Tone Show',
      author: 'The runner',
      artworkUrl: ARTWORK,
      description: 'Tones made on the runner, served by its audio server.',
    })
    data.ingest(
      showId,
      TONES.map(({ title, file, seconds, publishedAt }) => ({
        title,
        publishedAt,
        durationSeconds: seconds,
        enclosureUrl: new URL(file, `${audioServer}/`).href,
      })),
    )
  },
}

/**
 * The stand-in data service, keeping its records in `keptIn`. If nothing is
 * kept there yet, it starts from the `library` of that name, whose episodes
 * may be on the `audioServer`. If something is, it starts from that, and the
 * library isn't filled in again over it.
 */
export function standInData({
  library,
  keptIn,
  audioServer = null,
}: {
  library: string
  keptIn: TextStore
  audioServer?: string | null
}): FakeDataApi {
  const fill = Object.hasOwn(libraries, library) ? libraries[library] : undefined
  if (!fill) throw new Error(`There is no library named "${library}"`)
  const data = fakeDataApi({ keptIn })
  if (!data.restored) fill(data, audioServer)
  return data
}

/**
 * The backend half of the iPhone app's services (`assembleIphoneServices`),
 * with nothing of AWS: Amplify's own sign-in, over the stand-in Cognito, and
 * the stand-in data service, from `standInData`.
 *
 * It configures Amplify, so whatever builds the app on it must not: each
 * configure sets where Amplify keeps its tokens back to web storage. The
 * session's storage is put in use straight after, before anything can ask for
 * a token (`docs/iphone/sign-in.md`). From then on the stand-in Cognito
 * answers the page's requests to Cognito. Any other request goes on to the
 * network as before.
 */
export function standInBackend({
  library,
  keptIn,
  audioServer = null,
  page = globalThis,
}: {
  library: string
  keptIn: TextStore
  /** Where the runner's audio server is, for a library whose episodes are on it. */
  audioServer?: string | null
  /** Whose requests to Cognito are answered. */
  page?: Pick<typeof globalThis, 'fetch'>
}): Backend {
  const data = standInData({ library, keptIn, audioServer })
  return (session) => {
    Amplify.configure(fakeOutputs)
    cognitoUserPoolsTokenProvider.setKeyValueStorage(session.storage)
    answerCognito(page, new FakeCognito())
    return { auth: amplifyAuth(), data }
  }
}

/** From now on, the page's requests to Cognito are answered by `cognito`. */
function answerCognito(page: Pick<typeof globalThis, 'fetch'>, cognito: FakeCognito) {
  const network = page.fetch
  page.fetch = (input, init) => {
    const address = input instanceof Request ? input.url : String(input)
    return new URL(address).hostname.startsWith('cognito-idp.') ? cognito.fetch(input, init) : network(input, init)
  }
}
