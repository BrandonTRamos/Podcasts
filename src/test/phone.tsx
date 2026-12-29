// Entry for the WebKit CI build only. No production outputs, listeners or network.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../App'
import '../index.css'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './fakes'
import { owner } from './shows'

const native = new FakeNativeBridge()
// Let WebKit checks read exactly where the page asked iOS to put the native control.
Object.defineProperty(window, 'outputPlacement', { get: () => native.audioOutput.placement })
native.books.pages = [[{
  id: 'book', title: 'Windward', author: 'Alex Lake', duration: 3600, format: 'M4B', supported: true, edition: '2026',
}]]
window.addEventListener('chapters', () => native.audio.readChapters([
  { start: 0, title: 'Across the bay to the other side of the island' },
  { start: 1800, title: 'Home' },
]))
const data = fakeDataApi()
const categoryId = data.seedCategory('News and interviews')
for (let n = 1; n <= 18; n++) {
  const id = data.seedPodcast(`https://shows.test/${n}`, {
    title: `Show ${n}`, artworkUrl: 'https://shows.test/cover.svg', categoryId,
  })
  data.ingest(id, [{
    title: `Episode ${n}`, durationSeconds: 3600, publishedAt: new Date(2026, 0, n, 12).toISOString(),
  }])
  // Keep the scroll anchor far from the center of the page as it animates.
  if (n === 1) data.ingest(id, Array.from({ length: 32 }, (_, i) => ({
    title: `Earlier release ${i + 1}`, durationSeconds: 1800, publishedAt: new Date(2025, 11, i + 1, 12).toISOString(),
  })))
  // Before Latest's cutoff, a show with alternating row heights and a wrapped final title.
  if (n === 2) data.ingest(id, Array.from({ length: 12 }, (_, i) => ({
    title: `Field notes ${i + 1}` + [
      ' from the mountains with the writers, photographers and guides who crossed the range in winter',
      ' on the long journey home with our friends from the valley',
      '',
    ][i % 3],
    durationSeconds: 3600 + (i + 1) * 60, publishedAt: new Date(2025, 10, i + 1, 12).toISOString(),
  })))
}

const device = new FakeDevice()
device.library(owner).set('adSkippingEligible', 'yes')
window.addEventListener('offline', () => device.goOffline())
window.addEventListener('skippedAd', () => native.audio.skippedAd('break', 30, 60))
const auth = fakeAuth(owner, { device })
await auth.signIn(owner.email, owner.password)
const services = fakeIphoneServices({ auth, data, native, device })
createRoot(document.getElementById('root')!).render(<StrictMode><App services={services} /></StrictMode>)
