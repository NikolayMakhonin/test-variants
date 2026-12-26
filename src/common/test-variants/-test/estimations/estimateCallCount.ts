import type {
  ModeConfig,
  SequentialModeConfig,
  TestVariantsRunOptions,
} from 'src/common'
import type { NumberRange } from '@flemist/simple-utils'
import { StressTestArgs, TestArgs } from '../types'
import { LIMIT_MAX, MODES_DEFAULT } from '../constants'

/**
 * Calculates the minimum and the maximum count of test calls in a run. They are the same number, unless a variant fails,
 * or the time or chance decides how many tests run
 */
export function estimateCallCount(
  options: StressTestArgs,
  runOptions: TestVariantsRunOptions<TestArgs>,
  variantsCount: number,
  errorVariantIndex: number | null,
  withDelay: boolean,
): NumberRange {
  if (variantsCount === 0) {
    return [0, 0]
  }

  // With an index after the last variant, no variant fails
  if (errorVariantIndex != null && errorVariantIndex < variantsCount) {
    return [0, LIMIT_MAX]
  }

  const modes = runOptions.iterationModes ?? MODES_DEFAULT
  const modesAlive = modes.filter(isModeAlive)

  // Every pass of the run gives each mode one turn. With sequential modes, the run ends when each of them has completed
  // its own `cycles` as often as `runOptions.cycles` says. Without them, only the limits of the run end it
  let passes = modes.some(o => o.mode !== 'random') ? 0 : LIMIT_MAX
  for (const mode of modesAlive) {
    if (mode.mode !== 'random') {
      // Time passes only in tests with a delay. limitTime can then end a turn after its first test. With such short
      // turns the run needs the most passes
      const testsPerTurnMin =
        withDelay && mode.limitTime != null ? 1 : (mode.limitTests ?? LIMIT_MAX)
      passes = Math.max(
        passes,
        (runOptions.cycles ?? 1) *
          calcTurnsPerCompletion(mode, variantsCount, testsPerTurnMin),
      )
    }
  }

  let callCountMax = 0
  for (const mode of modesAlive) {
    callCountMax += calcTestsOfTurns(mode, variantsCount, passes)
  }
  callCountMax = Math.min(callCountMax, runOptions.limitTests ?? callCountMax)

  const hasTimeLimits =
    withDelay &&
    (runOptions.limitTime != null || modesAlive.some(o => o.limitTime != null))
  // With a template function, a random pick can lead to an arg without values. The turn then ends without this test
  const hasEmptyPicks =
    options.argType !== 'static' && modesAlive.some(o => o.mode === 'random')

  return [hasTimeLimits || hasEmptyPicks ? 0 : callCountMax, callCountMax]
}

/** Whether the limits of the mode let it make a test */
function isModeAlive(mode: ModeConfig): boolean {
  return (
    mode.limitTests !== 0 &&
    (mode.mode === 'random' ||
      (mode.cycles !== 0 && mode.attemptsPerVariant !== 0))
  )
}

/**
 * The turns that a mode needs to complete its cycles once. It notices the end only when it looks for the next test.
 * So when the last test fills its turn, one more turn follows, which has no test
 */
function calcTurnsPerCompletion(
  mode: SequentialModeConfig,
  variantsCount: number,
  testsPerTurn: number,
): number {
  return (
    Math.floor(calcTestsPerCompletion(mode, variantsCount) / testsPerTurn) + 1
  )
}

/** The tests that a mode makes to complete its cycles once */
function calcTestsPerCompletion(
  mode: SequentialModeConfig,
  variantsCount: number,
): number {
  return variantsCount * (mode.cycles ?? 1) * (mode.attemptsPerVariant ?? 1)
}

/** The tests that a mode makes in the given count of turns, if no time limit ends a turn early */
function calcTestsOfTurns(
  mode: ModeConfig,
  variantsCount: number,
  turns: number,
): number {
  const testsPerTurn = mode.limitTests ?? LIMIT_MAX
  if (mode.mode === 'random') {
    return turns * testsPerTurn
  }
  const turnsPerCompletion = calcTurnsPerCompletion(
    mode,
    variantsCount,
    testsPerTurn,
  )
  const completions = Math.floor(turns / turnsPerCompletion)
  const turnsRest = turns % turnsPerCompletion
  return (
    completions * calcTestsPerCompletion(mode, variantsCount) +
    turnsRest * testsPerTurn
  )
}
