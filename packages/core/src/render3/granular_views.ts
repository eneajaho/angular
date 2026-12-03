/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {InjectionToken} from '../di/injection_token';
import {EnvironmentProviders} from '../di/interface/provider';
import {makeEnvironmentProviders} from '../di/provider_collection';
import {CONTAINER_HEADER_OFFSET} from './interfaces/container';
import {DECLARATION_COMPONENT_VIEW, ENVIRONMENT, FLAGS, LView, LViewFlags} from './interfaces/view';
import {isGranularView, recordGranularViewForTraversal} from './granular_view_registry';
import {getFirstLContainer, getNextLContainer} from './util/view_traversal_utils';

export {isGranularView};

/**
 * EXPERIMENTAL: granular (per-view) change detection for built-in control flow.
 *
 * By default, all embedded views created by `@for`, `@if` and `@switch` are `CheckAlways` and
 * share the reactive consumer of their component. A signal change read in one `@for` row therefore
 * marks the whole component for refresh, and refreshing the component re-runs the template of
 * every row.
 *
 * When this flag is on, embedded views created by built-in control flow inside `OnPush`
 * components are "granular":
 * - they are not `CheckAlways`, so refreshing the component does not refresh them;
 * - they get their own reactive consumer, so a signal they read marks only that view for refresh;
 * - control flow marks them for refresh when their context changes (`$implicit`, `$index`,
 *   `$count` and `@if` aliases).
 *
 * Consequence (and why this is opt-in): a granular view only updates when its own signals or its
 * context change, or when it is marked dirty itself (e.g. by an event listener inside it). Plain
 * component fields read inside a block, and items mutated in place, are not picked up by
 * `markForCheck()` on the component.
 */
export const GRANULAR_VIEW_REFRESH = new InjectionToken<boolean>(
  typeof ngDevMode === 'undefined' || ngDevMode ? 'GRANULAR_VIEW_REFRESH' : '',
  {factory: () => false},
);

/**
 * Enables experimental granular change detection for `@for`, `@if` and `@switch` blocks inside
 * `OnPush` components. See `GRANULAR_VIEW_REFRESH`.
 */
export function provideExperimentalGranularViewRefresh(): EnvironmentProviders {
  return makeEnvironmentProviders([{provide: GRANULAR_VIEW_REFRESH, useValue: true}]);
}

/**
 * Whether an embedded view created by built-in control flow, declared in `declarationLView`,
 * should be granular.
 */
export function shouldCreateGranularView(declarationLView: LView): boolean {
  if (declarationLView[ENVIRONMENT].granularViewRefresh !== true) {
    return false;
  }
  const componentView = declarationLView[DECLARATION_COMPONENT_VIEW];
  // Only when declared directly in an `OnPush` component view or in another granular view. A
  // `CheckAlways` view in between (e.g. an `*ngFor` row or an `ngTemplateOutlet` template) has a
  // context that is not tracked here, so blocks inside it must stay `CheckAlways` to see changes.
  return (
    !(componentView[FLAGS] & LViewFlags.CheckAlways) &&
    (declarationLView === componentView || isGranularView(declarationLView))
  );
}

/**
 * Marks a granular view for refresh because its context changed.
 *
 * Nested blocks read their ancestors' context (for example `item` from an enclosing `@for` row),
 * so nested granular views are marked as well.
 *
 * This only sets the `RefreshView` flag and deliberately does not mark ancestors for traversal:
 * it is called from control-flow update instructions while the parent view is being refreshed,
 * and the parent refreshes its embedded views right after its template function runs.
 */
export function markGranularViewForContextRefresh(lView: LView): void {
  lView[FLAGS] |= LViewFlags.RefreshView;
  // Also record it, so that a targeted traversal finds it if it is not refreshed in this pass
  // (`markViewForRefresh` returns early once the flag is set and would not record it later).
  recordGranularViewForTraversal(lView);
  markGranularChildViewsForContextRefresh(lView);
}

/**
 * Marks the granular views nested in `lView` for refresh, for example when a `@let` value that they
 * may read changed. See `markGranularViewForContextRefresh`.
 */
export function markGranularChildViewsForContextRefresh(lView: LView): void {
  for (
    let lContainer = getFirstLContainer(lView);
    lContainer !== null;
    lContainer = getNextLContainer(lContainer)
  ) {
    for (let i = CONTAINER_HEADER_OFFSET; i < lContainer.length; i++) {
      const child = lContainer[i] as LView;
      if (isGranularView(child)) {
        markGranularViewForContextRefresh(child);
      }
    }
  }
}
