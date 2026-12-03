/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

// Measurement harness for the granular view refresh experiment (not a real test).
// Times ApplicationRef.tick() after a state change, with and without the flag, in Node + domino.
// Skipped by default. Run it with:
//   pnpm bazel test //packages/core/test/acceptance:acceptance --test_output=all \
//     --test_arg=--filter=timing --test_env=GRANULAR_TIMING=1 --nocache_test_results

import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  signal,
  WritableSignal,
  ɵprovideExperimentalGranularViewRefresh as provideExperimentalGranularViewRefresh,
} from '../../src/core';
import {TestBed} from '../../testing';

interface Row {
  id: number;
  label: WritableSignal<string>;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table>
      <tbody>
        @for (item of data(); track item.id) {
          <tr [class.danger]="item.id === selected()">
            <td>{{ countRow(item.id) }}</td>
            <td>
              <a href="#" (click)="selected.set(item.id)">{{ item.label() }}</a>
            </td>
            <td>
              <a href="#"><span class="glyphicon"></span></a>
            </td>
            <td></td>
          </tr>
        }
      </tbody>
    </table>
    <p>{{ title() }}</p>
  `,
})
class Bench {
  data = signal<Row[]>([]);
  selected = signal<number | null>(null);
  title = signal('t');
  rowRuns = 0;
  countRow(id: number) {
    this.rowRuns++;
    return id;
  }
}

const ROWS = 1000;
const WARMUP = 50;
const RUNS = 300;

type Scenario = {name: string; act: (cmp: Bench, i: number) => void};

const scenarios: Scenario[] = [
  {name: 'update 1 row', act: (cmp, i) => cmp.data()[i % ROWS].label.set('x' + i)},
  {
    name: 'update every 10th row',
    act: (cmp, i) => {
      const data = cmp.data();
      for (let r = 0; r < data.length; r += 10) data[r].label.set('y' + i);
    },
  },
  {name: 'select row (all rows read selected())', act: (cmp, i) => cmp.selected.set(i % ROWS)},
  {name: 'component-only signal', act: (cmp, i) => cmp.title.set('t' + i)},
  {name: 'nothing changed (tick only)', act: () => {}},
];

interface Result {
  tick: number;
  act: number;
  rowRuns: number;
}

async function measure(granular: boolean, scenario: Scenario): Promise<Result> {
  TestBed.resetTestingModule();
  if (granular) {
    TestBed.configureTestingModule({providers: [provideExperimentalGranularViewRefresh()]});
  }
  const fixture = TestBed.createComponent(Bench);
  const appRef = TestBed.inject(ApplicationRef);
  const cmp = fixture.componentInstance;
  const rows: Row[] = [];
  for (let i = 0; i < ROWS; i++) rows.push({id: i, label: signal('row ' + i)});
  cmp.data.set(rows);
  await fixture.whenStable();

  const ticks: number[] = [];
  const acts: number[] = [];
  const g = globalThis as any;
  for (let i = 0; i < WARMUP + RUNS; i++) {
    if (i === WARMUP) cmp.rowRuns = 0;
    // Approximate production mode while timing: no dev-mode asserts, no checkNoChanges pass.
    const devMode = g.ngDevMode;
    g.ngDevMode = false;
    const start = performance.now();
    scenario.act(cmp, i);
    const mid = performance.now();
    appRef.tick();
    const end = performance.now();
    g.ngDevMode = devMode;
    if (i >= WARMUP) {
      acts.push(mid - start);
      ticks.push(end - mid);
    }
    // Yield a macrotask (untimed) so the zoneless scheduler does not see endless notifications.
    await new Promise((resolve) => setTimeout(resolve));
  }
  fixture.destroy();
  return {tick: median(ticks), act: median(acts), rowRuns: cmp.rowRuns / RUNS};
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function best(results: Result[]): Result {
  return results.reduce((a, b) => (b.tick < a.tick ? b : a));
}

const ROUNDS = 5;
const us = (ms: number) => (ms * 1000).toFixed(1).padStart(7) + ' us';

const runTiming = typeof process !== 'undefined' && !!process.env['GRANULAR_TIMING'];

(runTiming ? describe : xdescribe)('granular view refresh (timing harness)', () => {
  it('prints timings', async () => {
    const lines: string[] = [];
    for (const scenario of scenarios) {
      const off: Result[] = [];
      const on: Result[] = [];
      for (let round = 0; round < ROUNDS; round++) {
        off.push(await measure(false, scenario));
        on.push(await measure(true, scenario));
      }
      const o = best(off);
      const n = best(on);
      lines.push(
        `${scenario.name.padEnd(40)}| tick off ${us(o.tick)} on ${us(n.tick)} = ${(o.tick / n.tick).toFixed(1).padStart(5)}x` +
          ` | set() off ${us(o.act)} on ${us(n.act)} | rows run off ${o.rowRuns} on ${n.rowRuns}`,
      );
    }
    console.log(
      `\n[granular-timing] ${ROWS} rows, best of ${ROUNDS} rounds x median of ${RUNS} runs\n` +
        lines.join('\n'),
    );
    expect(lines.length).toBe(scenarios.length);
  }, 600_000);
});
