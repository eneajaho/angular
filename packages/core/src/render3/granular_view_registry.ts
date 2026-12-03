/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {CONTAINER_HEADER_OFFSET, LContainer} from './interfaces/container';
import {isLContainer} from './interfaces/type_checks';
import {FLAGS, LView, LViewFlags, PARENT, TVIEW, TViewType} from './interfaces/view';

/**
 * EXPERIMENTAL (see `GRANULAR_VIEW_REFRESH`).
 *
 * Embedded views are `CheckAlways` unless they were created as granular views, so the absence of
 * the flag on an embedded view identifies a granular one (there is no free `LViewFlags` bit).
 */
export function isGranularView(lView: LView): boolean {
  return lView[TVIEW].type === TViewType.Embedded && !(lView[FLAGS] & LViewFlags.CheckAlways);
}

/**
 * Granular views that were marked for traversal, per container.
 *
 * In `ChangeDetectionMode.Targeted`, a container of granular views only visits the views listed
 * here instead of all of its views, so refreshing 1 row out of N costs O(1) instead of O(N).
 *
 * This is complete because every path that requires a targeted visit of a view (a dirty reactive
 * consumer, `markViewForRefresh`, view effects, after-render hooks, attaching a view) goes through
 * `markAncestorsForTraversal`, which records each granular view on the way up.
 */
const viewsToTraverse = new WeakMap<LContainer, LView[]>();

/** Records `lView` for targeted traversal of its container, if it is a granular view. */
export function recordGranularViewForTraversal(lView: LView): void {
  if (!isGranularView(lView)) {
    return;
  }
  const lContainer = lView[PARENT];
  if (lContainer === null || !isLContainer(lContainer)) {
    return;
  }
  const views = viewsToTraverse.get(lContainer);
  if (views === undefined) {
    viewsToTraverse.set(lContainer, [lView]);
  } else {
    views.push(lView);
  }
}

/** Whether the views of this container are granular (all views of a container share a template). */
export function isGranularContainer(lContainer: LContainer): boolean {
  const first = lContainer[CONTAINER_HEADER_OFFSET] as LView | undefined;
  return first !== undefined && isGranularView(first);
}

/**
 * Returns the views recorded for traversal in this container and resets the list. Views recorded
 * while the returned ones are processed go to a new list, picked up by the next traversal.
 */
export function takeGranularViewsToTraverse(lContainer: LContainer): LView[] | undefined {
  const views = viewsToTraverse.get(lContainer);
  if (views !== undefined) {
    viewsToTraverse.delete(lContainer);
  }
  return views;
}
