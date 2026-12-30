import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { clipLimit } from './clipWorkers.ts'
import type { Schedule } from './worker.ts'

export class BudgetPaused extends Error {
  readonly throttled: boolean
  constructor(throttled: boolean) {
    super()
    this.throttled = throttled
  }
}

const lease = 30 * 60_000
const day = 86_400_000
function key(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

// One durable journal per deployment and Listener. Only IDs, times and counts
// go here. Re-read the current enclosure and permissions for every attempt.
export function openQueue(config: Schedule, now: () => number) {
  const maxAttempts = config.maxAttempts ?? 3
  const dailyJobs = config.dailyJobs ?? 24
  const dailyTurns = config.dailyTurns ?? 160
  const concurrency = config.concurrency ?? 1
  const clipConcurrency = clipLimit(config.clipConcurrency)
  if (![dailyJobs, dailyTurns, maxAttempts, concurrency].every(n => Number.isSafeInteger(n) && n >= 0)
    || !maxAttempts || !concurrency || concurrency > 4) throw new Error('Invalid worker limits')
  const root = join(homedir(), '.local/state/tincan', key([config.Bucket, config.TableName, config.owner]))
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(root, 'queue.sqlite'))
  db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS polls(scope TEXT PRIMARY KEY, through INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY, show TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', expires INTEGER,
      token TEXT UNIQUE, until INTEGER, attempts INTEGER DEFAULT 0, due INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, requestId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage(day INTEGER PRIMARY KEY, jobs INTEGER DEFAULT 0, turns INTEGER DEFAULT 0, resume INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS slots(token TEXT PRIMARY KEY, workers INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS provider(id INTEGER PRIMARY KEY, capacity INTEGER NOT NULL);
    CREATE TEMP TABLE approved(show TEXT PRIMARY KEY);
  `)
  const shows = Object.keys(config.approvedShows).sort()
  for (const show of shows) db.prepare('INSERT INTO approved VALUES (?)').run(show)
  const scope = key([config.activatedAt, ...shows])
  const last = db.prepare('SELECT through FROM polls WHERE scope=?').get(scope)
  const start = Math.max(Date.parse(config.activatedAt), Number(last?.through ?? 0) - day)
  db.prepare("UPDATE jobs SET status='expired' WHERE status='ready' AND expires<=?").run(now() / 1000)
  // Reserve before the external action, never refund on a crash. There is
  // no await or remote I/O while another timer is excluded.
  function transaction<T>(run: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = run()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function usage() {
    const date = Math.floor(now() / day)
    const row = db.prepare('SELECT jobs, turns FROM usage WHERE day=?').get(date)
    const jobsToday = Number(row?.jobs ?? 0)
    const turnsToday = Number(row?.turns ?? 0)
    const throttled = Number(db.prepare('SELECT max(resume) AS resume FROM usage').get()!.resume) > now()
    return { date, jobsToday, turnsToday, throttled, paused: throttled || jobsToday >= dailyJobs || turnsToday >= dailyTurns }
  }
  function capacity() {
    const row = db.prepare('SELECT capacity FROM provider WHERE id=1').get()
    return Math.min(clipConcurrency, Number(row?.capacity ?? clipConcurrency))
  }
  function full() {
    const busy = db.prepare('SELECT sum(workers) AS n FROM slots JOIN jobs USING(token) WHERE until>?').get(now())
    return Number(busy?.n) >= capacity()
  }
  function throttle() {
    transaction(() => {
      if (!usage().throttled) {
        db.prepare('INSERT OR REPLACE INTO provider(id, capacity) VALUES (1, ?)').run(Math.max(1, Math.floor(capacity() / 2)))
      }
      db.prepare('UPDATE usage SET resume=max(resume, ?) WHERE day=(SELECT max(day) FROM usage)')
        .run(now() + 60 * 60_000)
    })
  }
  return {
    concurrency, clipConcurrency, throttle,
    async recover() {
      db.prepare('DELETE FROM usage WHERE day<?').run(Math.floor(now() / day) - 7)
      db.prepare("UPDATE jobs SET status='retryable', token=NULL, until=NULL WHERE status='processing' AND until<=?").run(now())
      db.prepare('DELETE FROM slots WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.token=slots.token)').run()
      for (const name of await readdir(root)) {
        if (!/^media-[a-f0-9-]{36}$/.test(name)) continue
        if (!db.prepare('SELECT 1 FROM jobs WHERE token=?').get(name.slice(6))) {
          await rm(join(root, name), { recursive: true, force: true })
        }
      }
    },
    claim(id: string) {
      const token = randomUUID()
      const row = transaction(() => {
        const { date, paused } = usage()
        if (paused || Number(db.prepare("SELECT count(*) AS n FROM jobs WHERE status='processing'").get()!.n) >= concurrency) return
        const job = db.prepare(`UPDATE jobs SET status='processing', token=?, until=?, attempts=attempts+1
          WHERE id=? AND status IN ('pending','retryable') AND due<=? AND attempts<? RETURNING attempts, due`)
          .get(token, now() + lease, id, now(), maxAttempts)
        if (job) db.prepare('INSERT INTO usage(day,jobs) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET jobs=jobs+1').run(date)
        return job
      })
      if (!row) return
      const attempt = Number(row.attempts)
      let submitted = false
      let renewAt = now() + lease / 2
      return {
        retry: attempt > 1 || Number(row.due) > 0,
        dir: join(root, 'media-' + token),
        renew() {
          const time = now()
          if (!db.prepare('UPDATE jobs SET until=? WHERE token=? AND until>?').run(time + lease, token, time).changes) {
            throw new Error('Lease lost')
          }
          renewAt = time + lease / 2
        },
        // Count only live leases. A crashed poll cannot strand capacity, and
        // an expired owner cannot release slots belonging to its replacement.
        acquire() {
          // Waiting for another episode must not commit a write on each poll.
          if (full()) {
            if (now() >= renewAt) this.renew()
            if (usage().throttled) throw new BudgetPaused(true)
            return
          }
          return transaction(() => {
            this.renew()
            const { throttled, turnsToday } = usage()
            if (throttled || turnsToday >= dailyTurns) throw new BudgetPaused(throttled)
            if (full()) return
            db.prepare('INSERT INTO slots VALUES (?,1) ON CONFLICT(token) DO UPDATE SET workers=workers+1').run(token)
            return () => { db.prepare('UPDATE slots SET workers=workers-1 WHERE token=?').run(token) }
          })
        },
        reserveTurn() {
          transaction(() => {
            this.renew()
            const { date, turnsToday, throttled } = usage()
            if (throttled || turnsToday >= dailyTurns) throw new BudgetPaused(throttled)
            db.prepare('INSERT INTO usage(day,turns) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET turns=turns+1').run(date)
          })
          submitted = true
        },
        defer(throttled: boolean) {
          // A cap reached after sending audio must consume an attempt. Otherwise
          // a long episode could use the entire allowance again every day.
          const charge = submitted && !throttled
          db.prepare(`UPDATE jobs SET status=?, token=NULL, until=NULL, attempts=attempts-?
            WHERE token=?`).run(charge ? 'retryable' : 'pending', charge ? 0 : 1, token)
        },
        fail(throttled = false) {
          if (throttled) throttle()
          transaction(() => {
            // Refund only the failure allowance. All job and turn reservations still count.
            const delay = Math.min(day, 15 * 60_000 * 2 ** (attempt - 1))
            db.prepare(`UPDATE jobs SET status='retryable', due=?, attempts=attempts-?, token=NULL, until=NULL
              WHERE token=?`).run(now() + delay, throttled ? 1 : 0, token)
          })
        },
        publishing(expires: number) {
          this.renew()
          db.prepare('UPDATE jobs SET expires=? WHERE token=?').run(expires, token)
        },
        ready(expires: number) {
          transaction(() => {
            const saved = db.prepare('UPDATE jobs SET status=?, expires=?, token=NULL, until=NULL WHERE token=?')
              .run(expires <= now() / 1000 ? 'expired' : 'ready', expires, token)
            if (submitted && saved.changes && !usage().throttled) {
              db.prepare('UPDATE provider SET capacity=capacity+1 WHERE capacity<?').run(clipConcurrency)
              db.prepare('DELETE FROM provider WHERE capacity>=?').run(clipConcurrency)
            }
          })
        },
      }
    },
    start: new Date(start).toISOString(),
    enqueue(id: string, show: string, requestId?: string) {
      if (!requestId) {
        db.prepare('INSERT OR IGNORE INTO jobs(id, show) VALUES (?, ?)').run(id, show)
        return
      }
      // A new explicit request may follow expiry or exhaustion. Retried
      // claims for that same request keep their journal and daily charges.
      transaction(() => {
        if (db.prepare('SELECT requestId FROM requests WHERE id=?').get(id)?.requestId === requestId) return
        if (db.prepare("SELECT id FROM jobs WHERE id=? AND status='processing'").get(id)) return
        db.prepare('INSERT OR REPLACE INTO jobs(id, show) VALUES (?, ?)').run(id, show)
        db.prepare('INSERT OR REPLACE INTO requests VALUES (?, ?)').run(id, requestId)
      })
    },
    checkpoint(through: number) {
      db.prepare(`INSERT INTO polls VALUES (?, ?) ON CONFLICT(scope)
        DO UPDATE SET through=max(through, excluded.through)`).run(scope, through)
    },
    // A crash between the remote commit and the local acknowledgement
    // must be resolved even when no more attempts can be started.
    uncertain() {
      return db.prepare(`SELECT id FROM jobs JOIN approved USING(show)
        WHERE status='retryable' AND expires IS NOT NULL`).all().map(row => String(row.id))
    },
    reconcile(id: string, expires?: number) {
      db.prepare(`UPDATE jobs SET status=CASE WHEN coalesce(?,expires)<=? THEN 'expired'
        WHEN ? IS NOT NULL THEN 'ready' ELSE 'retryable' END, expires=?
        WHERE id=? AND status='retryable' AND expires IS NOT NULL`)
        .run(expires ?? null, now() / 1000, expires ?? null, expires ?? null, id)
    },
    paused: () => usage().paused,
    pending() {
      return db.prepare(`SELECT id FROM jobs JOIN approved USING(show)
        WHERE status IN ('pending','retryable') AND due<=? AND attempts<? ORDER BY due, jobs.rowid`)
        .all(now(), maxAttempts).map(row => String(row.id))
    },
    // A cloud claim can only act on this particular job. Return times,
    // never identifiers, for reconciliation with the remote retry schedule.
    disposition(id: string) {
      const job = db.prepare('SELECT status, due, until, attempts FROM jobs WHERE id=?').get(id)
      if (!job) return
      const resume = db.prepare('SELECT max(resume) AS resume FROM usage').get()!.resume
      return {
        ready: job.status === 'ready' || job.status === 'expired',
        exhausted: job.status === 'retryable' && Number(job.attempts) >= maxAttempts,
        due: Math.max(Number(job.due), Number(job.until ?? 0)), resume: Number(resume ?? 0),
      }
    },
    report() {
      const counts = { pending: 0, processing: 0, retryable: 0, exhausted: 0, ready: 0, expired: 0 }
      for (const row of db.prepare(`SELECT CASE WHEN status='retryable' AND attempts>=? THEN 'exhausted'
        ELSE status END AS state, count(*) AS n FROM jobs JOIN approved USING(show) GROUP BY state`).all(maxAttempts)) {
        counts[row.state as keyof typeof counts] = Number(row.n)
      }
      const { jobsToday, turnsToday, paused, throttled } = usage()
      return { ...counts, clipConcurrency, clipCapacity: capacity(), jobsToday, turnsToday, paused, throttled, backlog: counts.pending + counts.retryable }
    },
    close: () => db.close(),
  }
}
