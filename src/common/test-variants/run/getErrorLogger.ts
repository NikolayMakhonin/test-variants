import type { Obj } from '@flemist/simple-utils'
import type { RunLogger } from '../log/RunLogger'
import type { RunContext } from './createRunContext'

/**
 * Gives the logger for an error that is not one of a test, such as that of onModeChange. If findBestError has found an
 * error of a test before, the best one stays the error of the run. The logger is then the FailedTest of the best one,
 * because it also keeps each error that it logs, so that the error of the run tells of it
 */
export function getErrorLogger<Args extends Obj>({
  state,
  runLogger,
}: Pick<RunContext<Args>, 'state' | 'runLogger'>): Pick<RunLogger, 'logError'> {
  return state.bestFailedTest ?? runLogger
}
