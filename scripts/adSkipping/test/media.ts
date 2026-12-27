import { spawnSync } from 'node:child_process'
import { test } from 'vitest'

// A local checkout or Amplify can lack these tools. CI installs them and
// checks that no case (including the speech fixtures) was skipped.
const available = (command: string) => spawnSync(command, ['-version']).status === 0
export const mediaTest = available('ffmpeg') && available('ffprobe') ? test : test.skip
