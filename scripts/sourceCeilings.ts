/**
 * Source files already over the limit when `sourceSize.ts` came in, each with the most lines it may have.
 * Lower or remove an entry as its file is split. Raising one, or adding one, needs a reason in the pull request.
 */
export const ceilings: Record<string, number> = {
  // One entry a line, with a blank line between, so that branches changing different entries merge.

  'ios/App/App/QueuePlayer.swift': 1881,

  'ios/App/App/SampleBufferPlaybackEngine.swift': 1302,

  'ios/App/App/StreamingPCMSource.swift': 1209,

  'src/SignedInApp.tsx': 972,

  'src/index.css': 3710,

  'src/iphonePlayer.ts': 839,
}
