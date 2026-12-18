import { planProgress } from '../plan/progress.js';
import { closureFor, readTaskStatuses } from '../gate/check.js';
import { NODE_TYPES } from '../engine/model.js';

/** A single bulk status snapshot feeds the table, progress bar and gate.
 * Requirements and risk controls also have plans, but no closure gate.
 * This is the UI preview only. Validator read errors still fail closed.
 */
export async function withPlan(analysis, plan) {
  if (!plan) return { ...analysis, plan: null };
  let statuses;
  try {
    statuses = await readTaskStatuses((plan.tasks ?? []).map((task) => task.key));
  } catch {
    // A failed preview should never turn a saved approval into an apparent
    // failure. Show unavailable tasks and withhold a verdict until refresh.
    return { ...analysis, plan, ...planProgress(analysis, plan, new Map()), statusUnavailable: true, gate: null };
  }
  const gate = analysis.root.type === NODE_TYPES.CHANGE_REQUEST ? await closureFor(analysis, plan, statuses) : null;
  return { ...analysis, plan, gate, ...planProgress(analysis, plan, statuses) };
}
