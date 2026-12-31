import type { ModeConfig } from '../../types'

/** Whether the mode ever makes a test. For a run, a mode that makes none because of a 0 counts as missing */
export function canModeTest(config: ModeConfig): boolean {
  return (
    config.limitTests !== 0 &&
    (config.mode === 'random' ||
      (config.cycles !== 0 && config.attemptsPerVariant !== 0))
  )
}
