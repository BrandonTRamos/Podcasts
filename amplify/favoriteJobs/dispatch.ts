import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { DescribeInstancesCommand, EC2Client, StartInstancesCommand, StopInstancesCommand } from '@aws-sdk/client-ec2'
import { dayOf, minute, type Control, type FavoriteQueue } from './queue.js'

type Queue = Pick<FavoriteQueue, 'control' | 'change' | 'due'>
export interface Machine {
  id: string
  status(): Promise<string>
  start(): Promise<void>
  stop(): Promise<void>
}
export function machine(id: string): Machine {
  const ec2 = new EC2Client({ maxAttempts: 3 })
  const request = { InstanceIds: [id] }
  return {
    id,
    async status() {
      const response = await ec2.send(new DescribeInstancesCommand(request))
      const instance = response.Reservations?.[0]?.Instances?.[0]
      if (instance?.InstanceId !== id || !instance.State?.Name) throw new Error('Unknown worker')
      return instance.State.Name
    },
    async start() { await ec2.send(new StartInstancesCommand(request)) },
    async stop() { await ec2.send(new StopInstancesCommand(request)) },
  }
}

const wakeable = (s: Control, now: number) =>
  s.mode === 'probe' || (s.mode === 'active' && (s.pauseUntil ?? 0) <= now)

export function stalled(s: Control, now: number) {
  switch (s.phase) {
    case 'starting': return now - (s.started ?? 0) > 5 * minute
    case 'running': return now - (s.started ?? 0) > 45 * minute || now - (s.beat ?? 0) > 4 * minute
    case 'stopping': return now - (s.stopping ?? 0) > 3 * minute
    case 'idle': return false
  }
}

// The worker reads generation *before* it checks the queue. New work either
// invalidates this transition or observes 'stopping' and waits for a new boot.
export async function beginStop(queue: Queue, boot: string, generation: number, now: number) {
  return queue.change(s => s.boot === boot && s.phase === 'running' && s.generation === generation
    ? { ...s, phase: 'stopping', stopping: now } : undefined)
}

/** Invoked by refresh-feeds, including on unchanged feeds. No polling Lambda.
 * A missed start, busy lease or delayed stop is retried at the next refresh. */
export async function dispatch(
  queue: Queue, host: Machine, enabled: () => Promise<boolean>,
  now = Date.now, wait: () => Promise<void> = () => delay(2000), waitMs = 100_000,
) {
  const initial = await queue.control()
  if (!initial || initial.instance !== host.id) return 'off'
  // Check the host even when there is no pending job. A guest shutdown
  // failure must not require another release before the bill can be stopped.
  if (stalled(initial, now()) || initial.mode === 'fault') {
    const status = await host.status()
    if (status === 'running') {
      const disabled = await queue.change(s =>
        s.instance === host.id && (s.mode === 'fault' || (s.boot === initial.boot && s.started === initial.started && stalled(s, now())))
          ? { ...s, mode: 'fault', reason: 'watchdog' } : undefined)
      if (disabled) {
        await host.stop()
        return 'watchdog'
      }
    } else if (status === 'stopped') {
      await queue.change(s => s.phase === initial.phase && s.boot === initial.boot && s.started === initial.started
        ? { ...s, phase: 'idle' } : undefined)
    }
  }
  if (!wakeable(initial, now()) || !await enabled()) return 'off'
  if (initial.mode !== 'probe' && !(await queue.due(now())).length) return 'empty'
  const token = randomUUID()
  const locked = await queue.change(s => s.instance === host.id && wakeable(s, now()) && (s.wake?.until ?? 0) <= now()
    ? { ...s, wake: { token, until: now() + 150_000 } } : undefined)
  if (!locked) return 'busy'
  try {
    const deadline = now() + waitMs
    for (;;) {
      const status = await host.status()
      const s = await queue.control()
      if (!s || s.instance !== host.id || s.wake?.token !== token || !wakeable(s, now())) return 'off'
      if (status === 'pending' || (status === 'running' && s.phase !== 'stopping')) return 'live'
      if (status === 'stopped') {
        if (!await enabled() || (s.mode !== 'probe' && !(await queue.due(now())).length)) return 'empty'
        const started = now()
        const ok = await queue.change(current => {
          if (current.wake?.token !== token || current.instance !== host.id || !wakeable(current, started)) return
          const day = dayOf(started)
          const starts = current.usage?.day === day ? current.usage.starts : 0
          if (starts >= 24) return
          return { ...current, phase: 'starting', started, usage: { day, starts: starts + 1 } }
        })
        if (!ok) return 'capped'
        try {
          await host.start()
          return 'started'
        } catch (error) {
          if (!(error instanceof Error && error.name === 'IncorrectInstanceState')) throw error
        }
      }
      if (now() >= deadline || !['running', 'stopping', 'stopped'].includes(status)) return 'deferred'
      await wait()
    }
  } finally {
    await queue.change(s => s.wake?.token === token ? { ...s, wake: undefined } : undefined)
  }
}
