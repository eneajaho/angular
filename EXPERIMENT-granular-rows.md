# Experiment: granular change detection for `@for`, `@if` and `@switch`

Branch `exp/granular-rows`. Not for upstream as is: an experiment to find out how much faster
targeted updates get when control-flow blocks are refreshed on their own.

## The problem

All embedded views created by `@for`, `@if` and `@switch` are `CheckAlways` and share the reactive
consumer of their component:

- `viewShouldHaveReactiveConsumer` returned `false` for embedded views
  (`packages/core/src/render3/reactive_lview_consumer.ts`).
- Embedded views were always created with `LViewFlags.CheckAlways`
  (`packages/core/src/render3/view_manipulation.ts`).

So in a list of 1,000 rows, a signal read in one row marks the **component** dirty, and refreshing
the component re-runs the template of **every** row. Signals tell Angular exactly which row
changed, and the runtime throws that information away.

## What the experiment changes

Opt-in, behind a private provider:

```ts
bootstrapApplication(App, {providers: [ɵprovideExperimentalGranularViewRefresh()]});
```

With the flag on, views created by built-in control flow inside `OnPush` components (the default
strategy in this version) are **granular**, when they are declared directly in the component
template or inside another granular block. Blocks inside a `CheckAlways` view (an `*ngFor` row, an
`ngTemplateOutlet` template) stay `CheckAlways`, because that view's context is not tracked.

| Piece                                                                                                                                                                     | Where                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Created without `CheckAlways`, so a component refresh does not refresh them                                                                                               | `view_manipulation.ts`, `control_flow.ts`                           |
| Get their own reactive consumer, so a signal read in a row marks only that row                                                                                            | `reactive_lview_consumer.ts`                                        |
| Marked for refresh when their context changes: `$implicit`, `$index`, `$count` (only rows that read it), `@if` aliases, and nested blocks that read an ancestor's context | `control_flow.ts`, `granular_views.ts`                              |
| Marked for refresh when a `@let` value in an enclosing view changes                                                                                                       | `let_declaration.ts`                                                |
| Targeted traversal visits only the rows recorded as needing it, instead of all siblings                                                                                   | `granular_view_registry.ts`, `view_utils.ts`, `change_detection.ts` |

Two changes apply to every app, flag or not, and keep behavior identical:

- `detectChangesInView` returns early for a view with nothing to refresh or traverse (the old code
  reached the same result after more reads and writes).
- `markAncestorsForTraversal` records granular views in a `WeakMap` keyed by container (a no-op
  check for non-granular views).

A fresh-context review of the diff traced both against the old code and found no behavior change
with the flag off.

## Results

Harness: `packages/core/test/acceptance/granular_views_perf_spec.ts`. Node + domino, 1,000 rows of
the js-framework-benchmark row template, `ngDevMode` off while timing, median of 300 runs, best of
5 rounds. Time is `ApplicationRef.tick()` only. The machine was under heavy load (load average
13–16 on 10 cores), so runs varied by up to 3x; the table shows a typical run, the range is in the
last column.

| Scenario                                  | Row templates run (off → on) | `tick()` off | `tick()` on | Speedup (range over runs) |
| ----------------------------------------- | ---------------------------- | ------------ | ----------- | ------------------------- |
| Update 1 row's signal                     | 1,000 → 1                    | 289 µs       | 11.5 µs     | **25x** (8–25x)           |
| Update every 10th row                     | 1,000 → 100                  | 261 µs       | 60 µs       | 4.4x (3–5x)               |
| Component-only signal                     | 1,000 → 0                    | 408 µs       | 290 µs      | 1.4x (1.4–5.6x)           |
| Select row (every row reads `selected()`) | 1,000 → 1,000                | 579 µs       | 521 µs      | ~1x                       |
| Nothing changed                           | 0 → 0                        | 2 µs         | 8 µs        | noise                     |

How to read this:

- **"Update 1 of N" is where the 50x lives.** The work dropped from 1,000 row templates to 1; what
  is left is the fixed cost of a tick. The speedup grows with N: at 10,000 rows the old cost is 10x
  larger and the new one is about the same.
- **"Every 10th row" is capped at about 10x** by definition (10% of the rows really changed).
- **"Component-only" is limited by touching 1,000 rows' memory.** No row template runs, but the
  `@for` reconciliation still walks every row's view and context, and the global traversal still
  checks every row's flags. Both are pointer-chasing over cold memory.
- **"Select row" gets nothing and the write gets slower**, because every row reads the same
  `selected()` signal: with the flag on, `selected.set()` notifies 1,000 row consumers (about
  80 µs instead of 5 µs). It needs a keyed selector (see below).
- These are change-detection times only. In a browser, a js-framework-benchmark frame also spends
  time in event dispatch, style, layout and paint, so the end-to-end gain is much smaller than the
  CD gain.

To run the harness:

```sh
pnpm bazel test //packages/core/test/acceptance:acceptance --test_output=all \
  --test_arg=--filter=timing --test_env=GRANULAR_TIMING=1 --nocache_test_results
```

Browser benchmark: `modules/benchmarks/src/js-web-frameworks/ng2_signals` (an `OnPush`,
signal-based copy of the js-web-frameworks benchmark with an extra "update 1 row" button). Add
`?granular` to the URL to turn the flag on. Not measured in a browser yet.

## What was verified

- `packages/core/test/acceptance/granular_views_spec.ts`, 20 specs: row-level refresh counts, flag
  off control, component-only signals, every 10th row, create/remove/reorder, item replaced with
  the same key (including a nested `@if` reading it), `$index`/`$first`/`$last`/`$count`, events
  inside a row, `Eager` components unchanged, `@if` alias, `@switch`, `@for` inside `@if`, signal
  in an `@if` nested in a row, child component inside a row, `@let`, one spec that documents
  the trade-off below, and three from the review: an `@if` inside an `*ngFor` row, a row that
  throws during refresh without losing other dirty rows, and `@for` contexts unchanged with the
  flag off.
- The tests can fail: breaking the registry, the `$implicit` refresh or the `$count` refresh on
  purpose turned 9 of 16 specs red; undoing each review fix turned its regression spec red.
- Core suites with the global changes in place: `acceptance` (2,763 specs), `render3`, `ivy`,
  `debug`, `signals`, `resource`, `authoring`, `foreign_component`, `core/test`: all pass.

Not verified: browsers (all runs are Node + domino), SSR and hydration, i18n blocks, `@defer`
inside rows, animations, Angular DevTools.

## The trade-off (why it is opt-in)

A granular view updates only when its own signals change, its context changes, a `@let` it may
read changes, or it is marked dirty itself (an event listener inside it). It does **not** update
when the component is marked for check. So inside blocks:

- plain (non-signal) component fields are not picked up by `markForCheck()`;
- items mutated in place (`item.label = 'x'`) are not picked up; use a signal or a new object;
- `Eager` components are not affected;
- with `provideCheckNoChangesConfig({exhaustive: true})`, these stale cases (and template reference
  variables such as `q.value` read in a row) are reported as `ExpressionChangedAfterItHasBeenChecked`
  errors, because the exhaustive pass refreshes every view. That is a useful diagnostic for finding
  them.

Other known limits: the flag is read from the root environment injector only (providing it in a
lazy route does nothing), and a targeted traversal visits dirty rows in the order they were marked,
not DOM order, so lifecycle hooks of rows in one container can run in a different order.

This is the "signal components" contract: if the template reads signals, Angular knows what to
refresh. Code written that way gets the speedup; code that relies on `markForCheck()` would break,
which is why this cannot be the default.

## Opinion

Worth pursuing, with a different opt-in. The runtime part is small (one consumer per block,
context marking, a dirty-row registry) and the gain on targeted updates is large and grows with
list size. The cost is semantic: it only works for templates that read state through signals.
That fits a per-component opt-in (for example a component flag, or a future signal-component
mode) much better than an app-wide provider, because one legacy component in the app would
otherwise break silently. The global `detectChangesInView` early return is independent of all of
this and could be proposed on its own.

## Next steps

1. **Keyed selector** for "select row": a Solid-style `createSelector` so `isSelected(row.id)`
   subscribes per key and only 2 rows refresh.
2. **Cheaper reconciliation of an unchanged list**: compare against a packed snapshot of the
   previous items instead of walking every row's view and context.
3. **Record `Dirty` rows too**, so the global traversal of a granular container can skip clean
   rows (fixes the "component-only" case).
4. **Per-component opt-in** in the compiler instead of the app-wide provider.
5. **Browser numbers** with `ng2_signals` (`?granular` on and off).
