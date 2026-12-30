/** Feature order lives here; each feature consumes only shared core contracts. */
import { classifyState } from '../../features/state/classify';
import { classifyDerived } from '../../features/derived/classify';
import { classifyRefs, refTargets } from '../../features/refs/classify';
import { classifySources, SourceQueries } from '../../features/sources/classify';
import { collectComputations } from '../../features/derived/computations';
import { componentFunctions, propBindings } from '../../features/props/classify';
import { checkComponentParameters } from '../../features/props/parameters';
import { checkLifecycleMarkers } from '../../features/effects/markers';
import { checkSnapshots } from '../../features/state/snapshot';
import { checkInstanceIds } from '../../features/ids/instance-id';
import { checkHandlerValues } from '../../features/handlers/handler-values';
import { checkElementContent } from '../plan/content-rules';
import type { Resolved } from '../resolve';
import { summarizeFunctions } from '../resolve/functions';
import { propertyReads } from '../resolve/members';
import { buildGraph } from '.';
import { escapingFacts } from './escaping';
import { InputQueries } from './inputs';
import type { SemanticGraph } from './model';
import type { FunctionNode } from '../resolve/functions';

/**
 * The program's component functions, as every stage identifies them. A feature that runs before
 * classification (`features/routes/`) asks here rather than importing another feature.
 */
export function programComponents(resolved: Resolved): ReadonlySet<FunctionNode> {
  return componentFunctions(resolved);
}

/** Planning reuses the same dependency caches and component identities. */
export interface ClassifiedGraph extends SemanticGraph {
  readonly queries: InputQueries;
  readonly components: ReadonlySet<FunctionNode>;
}

export function classifyGraph(resolved: Resolved): ClassifiedGraph {
  const properties = propertyReads(resolved);
  const summaries = summarizeFunctions(resolved, properties);
  const queries = new InputQueries(summaries, properties);
  const computations = collectComputations(resolved, queries);
  const components = componentFunctions(resolved);
  // Authoring mistakes that would otherwise show wrong output or fail at run time, refused
  // before anything is classified: the old positional props, a lifecycle marker used as a value,
  // an element given its content twice, and an event attribute given a change instead of a function.
  checkComponentParameters(resolved, components);
  checkLifecycleMarkers(resolved);
  checkSnapshots(resolved);
  checkInstanceIds(resolved, components);
  checkElementContent(resolved);
  checkHandlerValues(resolved);
  const props = propBindings(resolved, components);
  // Implicit ref writes supply reactive roots before derivation propagates.
  const state = classifyState(resolved, computations, props, properties);
  const sources = classifySources(state, new SourceQueries(summaries));
  const facts = classifyDerived(classifyRefs(sources, refTargets(resolved)), resolved.globals);
  const escaping = escapingFacts(resolved, queries, components);
  return {
    ...buildGraph(resolved, facts, escaping),
    functions: [...summaries.values()],
    queries,
    components,
  };
}
