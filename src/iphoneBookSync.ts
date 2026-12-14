import type { NativeChanges, StoredBook, StoredChange } from './native/changes'
import type { DataApi, Device } from './services'

/** The journal is the queue. Each answer prompts another read because Swift
 * can keep saving places even when this page is suspended. */
export function createBookSync(
  journal: NativeChanges,
  data: Pick<DataApi, 'listBookStates' | 'saveBookState'>,
  device: Pick<Device, 'isOnline' | 'watchConnectivity'>,
  owner: () => string | undefined,
) {
  let reread: (() => void) | undefined
  // A save can supersede an equal-time result for that book in an outstanding list.
  let refreshing: Set<string> | undefined
  const sending = new Set<string>()
  let refreshPending = false

  async function send(change: StoredBook) {
    const { owner: listener, bookId, position, finished, at, id } = change
    const page = reread
    const current = () => listener === owner() && page === reread
    if (!page || !current() || sending.has(bookId)) return
    sending.add(bookId)
    try {
      const winner = await data.saveBookState({ bookId, position, finished, at }, (sub) => sub === listener && current())
      if (!current()) return
      refreshing?.add(bookId)
      await journal.reconcile({ owner: listener, states: [winner], answering: id })
    } catch {
      return // Leave the change pending for the next read.
    } finally {
      if (page === reread) sending.delete(bookId)
    }
    if (current()) page()
  }

  const sync = {
    owner,
    connect(read: () => void) {
      reread = read
      const stop = device.watchConnectivity(() => {
        if (!device.isOnline()) return
        read()
        if (refreshPending) void sync.refresh()
      })
      return () => {
        stop()
        reread = undefined
        refreshPending = false
        refreshing = undefined
        sending.clear()
      }
    },
    sendPending(ordered: StoredChange[]) {
      if (!device.isOnline()) return
      for (const change of ordered) {
        if (change.kind !== 'book' || change.synced || change.owner !== owner()) continue
        void send(change)
      }
    },
    async refresh() {
      const page = reread
      const listener = owner()
      if (!page || !listener) return
      // Foreground can arrive just before the same listener's session renews.
      refreshPending = !device.isOnline()
      if (refreshPending) return
      const superseded = (refreshing = new Set<string>())
      try {
        const all = await data.listBookStates((sub) => sub === listener && page === reread && listener === owner())
        if (refreshing !== superseded || page !== reread || listener !== owner()) return
        const states = all.filter(({ bookId }) => !superseded.has(bookId))
        if (!states.length) return
        await journal.reconcile({ owner: listener, states })
        if (page === reread && listener === owner()) page()
      } catch {
        // Keep the journal's places until the next refresh.
      } finally {
        if (refreshing === superseded) refreshing = undefined
      }
    },
  }
  return sync
}
