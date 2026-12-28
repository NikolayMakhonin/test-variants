import { clockReal, type Obj } from '@flemist/simple-utils'
import type {
  AddLimitOptions,
  ModeState,
  VariantsIterator,
  VariantsIteratorLimit,
  VariantsIteratorOptions,
} from './types'
import type {
  ArgsWithSeed,
  BackwardModeConfig,
  ForwardModeConfig,
  ModeConfig,
  SequentialModeConfig,
} from 'src/common/test-variants/types'
import { VariantCursor } from './VariantCursor'
import { isModeSequential } from './helpers/mode'
import { extendTemplates, hasTemplates } from './helpers/template'

const DEFAULT_MODE_CONFIGS: ModeConfig[] = [{ mode: 'forward' }]

/** Creates test variants iterator with limiting capabilities */
export function createVariantsIterator<Args extends Obj>(
  options: VariantsIteratorOptions<Args>,
): VariantsIterator<Args> {
  // region initialize

  const {
    argsTemplates,
    equals,
    limitArgOnError,
    includeErrorVariant,
    getSeed,
    iterationModes,
    limitCompletionCount,
    limitTests,
    limitTime,
  } = options

  const clockInternal = options.clockInternal ?? clockReal

  // A copy, because extendTemplates changes it, and the object of the user should stay as it is
  const templates = { ...argsTemplates }

  const modeConfigs: readonly ModeConfig[] =
    iterationModes == null || iterationModes.length === 0
      ? DEFAULT_MODE_CONFIGS
      : iterationModes
  const modeStates: ModeState<Args>[] = []
  for (let i = 0, len = modeConfigs.length; i < len; i++) {
    modeStates.push(createModeState())
  }

  // Finds the variants of calcIndexes, so that the cursors of the modes keep their places
  const searchCursor = createCursor()

  const timeStart = clockInternal.time.value()
  let limit: VariantsIteratorLimit<Args> | null = null
  let modeIndex = 0
  let tests = 0

  function createModeState(): ModeState<Args> {
    return {
      cursor: createCursor(),
      attempts: 0,
      cycleCount: 0,
      completedCount: 0,
      testsInLastTurn: 0,
      tryNextVariantAttempts: 0,
      timeStart: null,
    }
  }

  function createCursor(): VariantCursor<Args> {
    return new VariantCursor({
      templates,
      equals,
      limitArgOnError,
      includeErrorVariant,
    })
  }

  // endregion

  // region calcIndexes

  /**
   * Calculates indexes for given args according to current templates and limit.
   * @return null if args are not in templates or beyond limit
   */
  function calcIndexes(args: ArgsWithSeed<Args>): number[] | null {
    return hasTemplates(templates, args) && searchCursor.moveTo(args)
      ? [...searchCursor.indexes]
      : null
  }

  // endregion

  // region addLimit

  function addLimit(addLimitOptions?: null | AddLimitOptions<Args>): void {
    const args = addLimitOptions?.args
    if (args == null) {
      return
    }

    const indexes = calcIndexes(args)
    const newLimit: VariantsIteratorLimit<Args> = {
      args,
      error: addLimitOptions?.error,
      tests: addLimitOptions?.tests ?? tests,
    }

    if (indexes == null) {
      // As long as there is no limit, null means that the templates do not give these args again,
      // for example when a template function creates new objects at each call.
      // Such args cannot limit the variants, but their error should not be lost
      limit ??= newLimit
      return
    }

    // Update limit property
    limit = newLimit

    searchCursor.setLimit(indexes)
    for (let i = 0, len = modeStates.length; i < len; i++) {
      modeStates[i].cursor.setLimit(indexes)
    }
  }

  // endregion

  // region iterator

  function next(): ArgsWithSeed<Args> | null {
    if (!canModesPassIterate()) {
      return null
    }

    const args = modeIterate()
    if (args != null) {
      modeStates[modeIndex].testsInLastTurn++
      tests++
    }

    return args
  }

  // region modes pass

  function canModesPassIterate(): boolean {
    if (isGlobalLimitTestsReached()) {
      return false
    }

    if (isGlobalLimitTimeReached()) {
      return false
    }

    if (hasSequentialModes()) {
      if (isGlobalLimitCompletionCountZero()) {
        return false
      }
      if (!isAnySequentialModeAlive()) {
        return false
      }
    }

    if (!isAnyModeAlive()) {
      return false
    }

    return true
  }

  function isGlobalLimitTestsReached(): boolean {
    if (limitTests != null && tests >= limitTests) {
      return true
    }
    return false
  }

  function isGlobalLimitTimeReached(): boolean {
    if (
      limitTime != null &&
      clockInternal.time.value() - timeStart >= limitTime
    ) {
      return true
    }
    return false
  }

  function isGlobalLimitCompletionCountZero(): boolean {
    if (!hasSequentialModes()) {
      throw new Error('Unexpected behavior')
    }
    return limitCompletionCount != null && limitCompletionCount <= 0
  }

  function isAnySequentialModeAlive(): boolean {
    if (!hasSequentialModes()) {
      throw new Error('Unexpected behavior')
    }

    for (let i = 0, len = modeConfigs.length; i < len; i++) {
      if (isModeCyclesSupported(modeConfigs[i]) && isModeAlive(i)) {
        return true
      }
    }
    return false
  }

  function isAnyModeAlive(): boolean {
    for (let i = 0, len = modeConfigs.length; i < len; i++) {
      if (isModeAlive(i)) {
        return true
      }
    }
    return false
  }

  function nextMode(): boolean {
    if (!canModesPassIterate()) {
      return false
    }

    if (modeIndex < modeConfigs.length - 1) {
      modeIndex++
      return true
    }

    if (!canNextModesPass()) {
      return false
    }

    nextModesPass()
    return true
  }

  // region canNextModesPass

  function canNextModesPass() {
    // When sequential modes exist alongside random modes,
    // iteration terminates when sequential modes reach their completion count limit
    // When only random modes exist,
    // iteration terminates based exclusively on global limits
    if (hasSequentialModes()) {
      const minCompletedCount = calcMinCompletedCount()
      if (
        limitCompletionCount != null &&
        minCompletedCount >= limitCompletionCount
      ) {
        return false
      }
    }

    return true
  }

  function hasSequentialModes(): boolean {
    for (let i = 0, len = modeConfigs.length; i < len; i++) {
      if (isModeSequential(modeConfigs[i])) {
        return true
      }
    }
    return false
  }

  function calcMinCompletedCount(): number {
    let hasSequentialModes = false
    let minCompletedCount: number = Infinity
    for (let i = 0, len = modeStates.length; i < len; i++) {
      const modeState = modeStates[i]
      const modeConfig = modeConfigs[i]
      if (isModeSequential(modeConfig)) {
        hasSequentialModes = true
        if (isModeAlive(i) && modeState.completedCount < minCompletedCount) {
          minCompletedCount = modeState.completedCount
        }
      }
    }

    if (!hasSequentialModes) {
      throw new Error('Unexpected behavior')
    }

    return minCompletedCount
  }

  function isModeAlive(modeIndex: number): boolean {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (modeConfig.limitTests != null && modeConfig.limitTests <= 0) {
      return false
    }

    if (isModeCyclesSupported(modeConfig)) {
      if (modeConfig.cycles != null && modeConfig.cycles <= 0) {
        return false
      }
      if (
        modeConfig.attemptsPerVariant != null &&
        modeConfig.attemptsPerVariant <= 0
      ) {
        return false
      }
    }

    return modeState.tryNextVariantAttempts < 2
  }

  // endregion

  function nextModesPass(): void {
    modeIndex = 0
    for (let i = 0, len = modeStates.length; i < len; i++) {
      const modeState = modeStates[i]
      modeState.testsInLastTurn = 0
      modeState.timeStart = null
    }
  }

  // endregion

  // region modeIterate

  /** @return args or null if mode completed all cycles or cannot be iterated */
  function modeIterate(): ArgsWithSeed<Args> | null {
    let tryCount = 0
    while (tryCount < 2) {
      if (!canModeIterate()) {
        // Stop mode iterator
        return null
      }

      const args = nextModeVariant()
      if (args != null) {
        // Produce test args
        return args
      }

      if (isModeCyclesSupported(modeConfigs[modeIndex])) {
        const modeCycleCompleted = nextModeCycle()
        if (modeCycleCompleted) {
          // Stop mode iterator
          return null
        }
      }

      tryCount++
    }

    // No variants left to iterate in this mode
    return null
  }

  function canModeIterate(): boolean {
    const modeConfig = modeConfigs[modeIndex]

    if (isModeLimitTestsReached()) {
      return false
    }

    if (isModeLimitTimeReached()) {
      return false
    }

    if (isModeCyclesSupported(modeConfig)) {
      if (!hasModeAnyCyclesToRun(modeIndex)) {
        return false
      }
    }

    // TODO:
    // if (!isModeAlive(modeIndex)) {
    //   return false
    // }

    return true
  }

  function isModeLimitTestsReached(): boolean {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (
      modeConfig.limitTests != null &&
      modeState.testsInLastTurn >= modeConfig.limitTests
    ) {
      return true
    }

    return false
  }

  function isModeLimitTimeReached(): boolean {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (
      modeConfig.limitTime != null &&
      modeState.timeStart != null &&
      clockInternal.time.value() - modeState.timeStart >= modeConfig.limitTime
    ) {
      return true
    }

    return false
  }

  function isModeCyclesSupported(
    modeConfig: ModeConfig,
  ): modeConfig is ForwardModeConfig | BackwardModeConfig {
    return isModeSequential(modeConfig)
  }

  function hasModeAnyCyclesToRun(modeIndex: number): boolean {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (!isModeCyclesSupported(modeConfig)) {
      throw new Error('Unexpected behavior')
    }

    if (modeState.cycleCount < (modeConfig.cycles ?? 1)) {
      return true
    }

    return false
  }

  /** @return true if mode completed a full cycle */
  function nextModeCycle(): boolean {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (!isModeCyclesSupported(modeConfig)) {
      throw new Error('Unexpected behavior')
    }

    modeState.cycleCount++
    if (modeState.cycleCount >= (modeConfig.cycles ?? 1)) {
      modeState.cycleCount = 0
      modeState.completedCount++
      return true
    }

    return false
  }

  // endregion

  // region mode iterate

  function nextModeVariant(): ArgsWithSeed<Args> | null {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (isModeAttemptsSupported(modeConfig)) {
      if (isAttemptsPerVariantZero()) {
        // Stop mode iterator
        return null
      }
      const args = nextModeAttempt()
      if (args != null) {
        if (modeState.timeStart == null) {
          // Alternative condition is modeState.testsInLastTurn === 0
          modeState.timeStart = clockInternal.time.value()
        }

        // Produce test args
        return args
      }
    }

    if (!nextVariant()) {
      modeState.tryNextVariantAttempts++
      return null
    }

    modeState.tryNextVariantAttempts = 0

    if (isModeAttemptsSupported(modeConfig)) {
      resetModeAttempts()
    }

    if (modeState.timeStart == null) {
      // Alternative condition is modeState.testsInLastTurn === 0
      modeState.timeStart = clockInternal.time.value()
    }

    return injectSeed(modeState.cursor.args)
  }

  // region mode attempts per variant

  function nextModeAttempt() {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (!isModeAttemptsSupported(modeConfig)) {
      throw new Error('Unexpected behavior')
    }

    if (isAttemptsPerVariantZero()) {
      throw new Error('Unexpected behavior')
    }

    const attemptsPerVariant =
      (modeConfig as SequentialModeConfig).attemptsPerVariant ?? 1
    if (modeState.attempts > 0 && modeState.attempts < attemptsPerVariant) {
      // The variant can be excluded while it has attempts left: by its own error, or by an error in another mode
      if (!modeState.cursor.isAllowed()) {
        return null
      }
      modeState.attempts++
      return injectSeed(modeState.cursor.args)
    }

    return null
  }

  function resetModeAttempts() {
    const modeConfig = modeConfigs[modeIndex]
    const modeState = modeStates[modeIndex]

    if (!isModeAttemptsSupported(modeConfig)) {
      throw new Error('Unexpected behavior')
    }

    if (isAttemptsPerVariantZero()) {
      throw new Error('Unexpected behavior')
    }

    modeState.attempts = 1
  }

  function isModeAttemptsSupported(
    modeConfig: ModeConfig,
  ): modeConfig is ForwardModeConfig | BackwardModeConfig {
    return isModeSequential(modeConfig)
  }

  function isAttemptsPerVariantZero(): boolean {
    const modeConfig = modeConfigs[modeIndex]
    if (!isModeAttemptsSupported(modeConfig)) {
      throw new Error('Unexpected behavior')
    }
    const attemptsPerVariant =
      (modeConfig as SequentialModeConfig).attemptsPerVariant ?? 1
    return attemptsPerVariant <= 0
  }

  // endregion

  function nextVariant(): boolean {
    const modeConfig = modeConfigs[modeIndex]
    const { cursor } = modeStates[modeIndex]

    switch (modeConfig.mode) {
      case 'forward':
        return cursor.moveToNext()
      case 'backward':
        return cursor.moveToPrev()
      case 'random':
        return cursor.moveToRandom()
      default:
        throw new Error(`Unknown mode: ${(modeConfig as any).mode}`)
    }
  }

  function injectSeed(args: Args): ArgsWithSeed<Args> {
    const argsWithSeed = { ...args } as ArgsWithSeed<Args>
    if (getSeed != null) {
      argsWithSeed.seed = getSeed({ tests })
    }
    return argsWithSeed
  }

  // endregion

  // endregion

  const iterator: VariantsIterator<Args> = {
    get limit() {
      return limit
    },
    get modeIndex() {
      return modeIndex
    },
    get modeConfigs() {
      return modeConfigs
    },
    get modeStates() {
      return modeStates
    },
    get tests() {
      return tests
    },
    calcIndexes,
    extendTemplates(variants) {
      extendTemplates(templates, variants, equals)
    },
    addLimit,
    next,
    nextMode,
  }

  return iterator
}
