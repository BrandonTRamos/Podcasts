import { execFileSync } from 'node:child_process'

/** Runs git in a test's own repository, committing as a made-up author whatever this machine's settings. */
export function git(repo: string, ...args: string[]): string {
  const settings = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false']
  return execFileSync('git', [...settings, ...args], { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
}
