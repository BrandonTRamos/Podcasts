import { randomUUID } from 'node:crypto'
import { beginStop } from '../../../amplify/favoriteJobs/dispatch.ts'
import { minute, type Claim, type FavoriteQueue } from '../../../amplify/favoriteJobs/queue.ts'
import type { Result, Work, Config } from './episode.ts'

type Queue = Pick<FavoriteQueue, 'change' | 'control' | 'due' | 'claim' | 'renew' | 'finish' | 'defer'>
type Run = (work: Work, signal: AbortSignal) => Promise<Result>

export async function settle(queue: Queue, job: Claim, result: Result, now: number) {
  const { state } = result
  if (state === 'verified') throw new Error('Probe cannot consume a job')
  if (state === 'login' || state === 'pause') {
    await queue.defer(job, now, Math.max(result.resume ?? now, result.due ?? 0), true)
  } else if (state === 'retry') {
    // A lost reply after the final publication must still get a read-only
    // reconciliation. The child checks for a ready row before the attempt cap.
    if (job.attempts > 3) await queue.finish(job, now, 'exhausted')
    else await queue.defer(job, now, Math.max(result.due ?? 0, now + 15 * minute * 2 ** (job.attempts - 1)))
  } else {
    await queue.finish(job, now, state)
  }
}

async function supervised(queue: Queue, work: Work, run: Run, now: () => number): Promise<Result> {
  const abort = new AbortController()
  let renewing: Promise<void> | undefined
  async function beat() {
    const at = now()
    const ok = await queue.change(s => s.phase === 'running' && s.boot === work.boot && s.mode === (work.job ? 'active' : 'probe')
      ? { ...s, beat: at } : undefined)
    if (!ok) throw new Error('Worker disabled')
    if (work.job) await queue.renew(work.job, at)
  }
  const timer = setInterval(() => {
    renewing ??= beat().catch(() => abort.abort()).finally(() => { renewing = undefined })
  }, 30_000)
  try { return await run(work, abort.signal) }
  catch { return { state: 'retry' } }
  finally {
    clearInterval(timer)
    await renewing
  }
}

export async function drain(
  queue: Queue, config: Config, run: Run, enabled: () => Promise<boolean>,
  now = Date.now, boot = randomUUID(),
) {
  const started = now()
  const start = await queue.change(s => s.instance === config.instance && s.phase === 'starting'
    && (s.mode === 'active' || s.mode === 'probe') && started - (s.started ?? 0) < 5 * minute
    ? { ...s, phase: 'running', boot, release: config.release, beat: started } : undefined)
  if (!start) return
  try {
    while (true) {
      const state = await queue.control()
      if (!state || state.boot !== boot || state.phase !== 'running') return
      if (state.mode === 'probe') {
        const result = await supervised(queue, { config, boot }, run, now)
        await queue.change(s => s.boot !== boot || s.mode !== 'probe' ? undefined : {
          ...s, phase: 'stopping', stopping: now(),
          ...(result.state === 'verified' ? { mode: 'off', verifiedAt: now(), reason: undefined }
            : { mode: result.state === 'login' ? 'login' : 'fault', reason: 'probe' }),
        })
        return
      }
      const at = now()
      // Leave time to flush state before systemd's hard deadline. A backlog
      // is durable and will be picked up by the next ordinary refresh.
      const available = state.mode === 'active' && (state.pauseUntil ?? 0) <= at
        && at - started < 25 * minute && await enabled()
      const [next] = available ? await queue.due(at) : []
      if (!next) {
        if (await beginStop(queue, boot, state.generation, now())) return
        continue
      }
      const job = await queue.claim(next, now())
      if (!job) continue
      const result = await supervised(queue, { config, boot, job }, run, now)
      await settle(queue, job, result, now())
      console.info(JSON.stringify({ outcome: result.state, ...result.metrics }))
      await queue.change(s => s.boot !== boot || s.mode !== 'active' ? undefined : {
        ...s, beat: now(), completedAt: now(), pauseUntil: result.resume,
        ...(result.state === 'login' && { mode: 'login', reason: 'login' }),
      })
    }
  } catch {
    await queue.change(s => s.boot !== boot || !['active', 'probe'].includes(s.mode) ? undefined
      : { ...s, phase: 'stopping', stopping: now(), mode: 'fault', reason: 'worker' }).catch(() => {})
    throw new Error('Worker stopped')
  }
}
