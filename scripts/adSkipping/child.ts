import type { ChildProcess } from 'node:child_process'

// Keep the workspace and worker slot until the process and its stdio close.
// Node's spawn({ signal }) can reject on abort while the child is still writing.
export function supervise(child: ChildProcess, signal?: AbortSignal) {
  let force: NodeJS.Timeout | undefined
  let done = false
  function stop() {
    if (done || force) return
    child.kill()
    force = setTimeout(() => {
      child.kill('SIGKILL')
      child.stdout?.destroy()
      child.stderr?.destroy()
    }, 2000)
  }
  const closed = new Promise<void>(resolve => child.once('close', () => {
    done = true
    signal?.removeEventListener('abort', stop)
    clearTimeout(force)
    resolve()
  }))
  if (signal?.aborted) stop()
  else signal?.addEventListener('abort', stop, { once: true })
  return { stop, closed }
}
