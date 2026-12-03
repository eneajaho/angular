/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {NgFor} from '@angular/common';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  inject,
  signal,
  WritableSignal,
  ɵprovideExperimentalGranularViewRefresh as provideExperimentalGranularViewRefresh,
} from '../../src/core';
import {TestBed} from '../../testing';

interface Row {
  id: number;
  label: WritableSignal<string>;
}

function makeRows(count: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({id: i, label: signal(`row ${i}`)});
  }
  return rows;
}

/** Counts template executions per key, so tests can assert which views were refreshed. */
class RenderLog {
  counts = new Map<unknown, number>();
  record<T>(key: unknown, value: T): T {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    return value;
  }
  total(): number {
    let total = 0;
    for (const count of this.counts.values()) total += count;
    return total;
  }
  reset(): void {
    this.counts.clear();
  }
}

function enableGranularViews() {
  TestBed.configureTestingModule({providers: [provideExperimentalGranularViewRefresh()]});
}

describe('experimental granular view refresh', () => {
  describe('@for rows', () => {
    @Component({
      changeDetection: ChangeDetectionStrategy.OnPush,
      template: `
        <span>{{ log.record('component', title()) }}</span>
        @for (row of rows(); track row.id) {
          <p>{{ log.record(row.id, row.label()) }}</p>
        }
      `,
    })
    class OnPushList {
      log = new RenderLog();
      title = signal('list');
      rows = signal(makeRows(100));
    }

    it('refreshes only the row whose signal changed', async () => {
      enableGranularViews();
      const fixture = TestBed.createComponent(OnPushList);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.rows()[42].label.set('changed');
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelectorAll('p')[42].textContent).toBe('changed');
      expect(cmp.log.counts.get(42)).toBe(1);
      // Neither the component template nor any other row ran.
      expect(cmp.log.total()).toBe(1);
    });

    it('refreshes every row when the flag is off (control)', async () => {
      const fixture = TestBed.createComponent(OnPushList);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.rows()[42].label.set('changed');
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelectorAll('p')[42].textContent).toBe('changed');
      // Today's behavior: the component template plus all 100 rows run again.
      expect(cmp.log.total()).toBe(101);
    });

    it('does not refresh rows when only a component-level signal changes', async () => {
      enableGranularViews();
      const fixture = TestBed.createComponent(OnPushList);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.title.set('new title');
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelector('span').textContent).toBe('new title');
      expect(cmp.log.total()).toBe(1);
      expect(cmp.log.counts.get('component')).toBe(1);
    });

    it('updates every 10th row and nothing else', async () => {
      enableGranularViews();
      const fixture = TestBed.createComponent(OnPushList);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      const rows = cmp.rows();
      for (let i = 0; i < rows.length; i += 10) {
        rows[i].label.update((l) => l + ' !!!');
      }
      await fixture.whenStable();

      const paragraphs = fixture.nativeElement.querySelectorAll('p');
      expect(paragraphs[0].textContent).toBe('row 0 !!!');
      expect(paragraphs[1].textContent).toBe('row 1');
      expect(paragraphs[90].textContent).toBe('row 90 !!!');
      expect(cmp.log.total()).toBe(10);
    });

    it('still creates, removes and reorders rows', async () => {
      enableGranularViews();
      const fixture = TestBed.createComponent(OnPushList);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;

      const rows = cmp.rows().slice(0, 3);
      cmp.rows.set(rows);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['row 0', 'row 1', 'row 2']);

      cmp.rows.set([rows[2], rows[0], rows[1]]);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['row 2', 'row 0', 'row 1']);

      cmp.rows.set([...rows, {id: 99, label: signal('new')}]);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['row 0', 'row 1', 'row 2', 'new']);
    });

    it('refreshes a row when its item is replaced by a new object with the same key', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @for (item of items(); track item.id) {
            <p>
              {{ item.name }}
              @if (item.done) {
                <b>{{ item.name }} done</b>
              }
            </p>
          }
        `,
      })
      class Cmp {
        items = signal([
          {id: 1, name: 'a', done: true},
          {id: 2, name: 'b', done: false},
        ]);
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent.replace(/\s+/g, '')).toBe('aadoneb');

      fixture.componentInstance.items.set([
        {id: 1, name: 'A', done: true},
        {id: 2, name: 'b', done: true},
      ]);
      await fixture.whenStable();

      // The row and the @if nested inside it both read `item` from the row context.
      expect(fixture.nativeElement.textContent.replace(/\s+/g, '')).toBe('AAdonebbdone');
    });

    it('keeps $index, $first, $last and $count up to date', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @for (item of items(); track item; let i = $index, last = $last, count = $count) {
            <p>{{ item }}:{{ i }}/{{ count }}{{ last ? ' last' : '' }}</p>
          }
        `,
      })
      class Cmp {
        items = signal(['a', 'b', 'c']);
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['a:0/3', 'b:1/3', 'c:2/3 last']);

      // Remove from the middle: indexes shift, count changes.
      fixture.componentInstance.items.set(['a', 'c']);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['a:0/2', 'c:1/2 last']);

      // Append: only the count and $last change for existing rows.
      fixture.componentInstance.items.set(['a', 'c', 'd']);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['a:0/3', 'c:1/3', 'd:2/3 last']);
    });

    it('refreshes a row marked dirty by an event listener inside it', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @for (row of rows; track row.id) {
            <button (click)="row.clicks = row.clicks + 1">{{ row.clicks }}</button>
          }
        `,
      })
      class Cmp {
        rows = [
          {id: 1, clicks: 0},
          {id: 2, clicks: 0},
        ];
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      const buttons = fixture.nativeElement.querySelectorAll('button');

      buttons[1].click();
      await fixture.whenStable();

      expect(buttons[0].textContent).toBe('0');
      expect(buttons[1].textContent).toBe('1');
    });

    it('does not change Eager (CheckAlways) components', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.Eager,
        template: `
          @for (row of rows(); track row.id) {
            <p>{{ log.record(row.id, row.label()) }}</p>
          }
        `,
      })
      class DefaultList {
        log = new RenderLog();
        rows = signal(makeRows(10));
      }

      const fixture = TestBed.createComponent(DefaultList);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.rows()[3].label.set('changed');
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelectorAll('p')[3].textContent).toBe('changed');
      // All 10 rows ran again (twice in dev mode, because of the checkNoChanges pass).
      expect(cmp.log.counts.size).toBe(10);
      expect(cmp.log.counts.get(0)).toBeGreaterThan(0);
    });

    it('documents the trade-off: plain fields in rows are not refreshed by markForCheck', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          <span>{{ suffix }}</span>
          @for (row of rows; track row) {
            <p>{{ row }}{{ suffix }}</p>
          }
        `,
      })
      class Cmp {
        cdr = inject(ChangeDetectorRef);
        rows = ['a'];
        suffix = '?';
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();

      fixture.componentInstance.suffix = '!';
      fixture.componentInstance.cdr.markForCheck();
      await fixture.whenStable();

      // The component template updates, the granular row does not: rows must read signals.
      expect(fixture.nativeElement.querySelector('span').textContent).toBe('!');
      expect(fixture.nativeElement.querySelector('p').textContent).toBe('a?');
    });
  });

  describe('@let', () => {
    it('refreshes rows that read a @let declared in the component template', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @let total = items().length;
          @for (item of items(); track item) {
            <p>{{ item }} of {{ total }}</p>
          }
        `,
      })
      class Cmp {
        items = signal(['a', 'b']);
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['a of 2', 'b of 2']);

      fixture.componentInstance.items.set(['a', 'b', 'c']);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['a of 3', 'b of 3', 'c of 3']);
    });
  });

  describe('targeted traversal reaches nested dirty views', () => {
    it('updates a signal read in an @if nested inside a row', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @for (row of rows; track row.id) {
            <p>
              @if (row.visible()) {
                <b>{{ log.record(row.id, row.label()) }}</b>
              }
            </p>
          }
        `,
      })
      class Cmp {
        log = new RenderLog();
        rows = makeRows(50).map((row) => ({...row, visible: signal(true)}));
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.rows[30].label.set('nested change');
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelectorAll('b')[30].textContent).toBe('nested change');
      expect(cmp.log.total()).toBe(1);

      cmp.rows[30].visible.set(false);
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelectorAll('p')[30].textContent).toBe('');
      expect(fixture.nativeElement.querySelectorAll('b').length).toBe(49);
    });

    it('updates a child component inside a row when its own signal changes', async () => {
      enableGranularViews();

      @Component({
        selector: 'counter',
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `{{ count() }}`,
      })
      class Counter {
        count = signal(0);
      }

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        imports: [Counter],
        template: `
          @for (id of ids; track id) {
            <counter />
          }
        `,
      })
      class Cmp {
        ids = [1, 2, 3];
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();

      const counters = fixture.debugElement.queryAll((el) => el.name === 'counter');
      (counters[2].componentInstance as Counter).count.set(5);
      await fixture.whenStable();

      expect(counters.map((c) => c.nativeElement.textContent)).toEqual(['0', '0', '5']);
    });
  });

  describe('review regressions', () => {
    it('keeps blocks inside a CheckAlways view (an *ngFor row) up to date', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        imports: [NgFor],
        template: `
          <div *ngFor="let item of items(); trackBy: byId">
            @if (show()) {
              <p>{{ item.name }}</p>
            }
          </div>
        `,
      })
      class Cmp {
        items = signal([{id: 1, name: 'a'}]);
        show = signal(true);
        byId = (_: number, item: {id: number}) => item.id;
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['a']);

      // Same id, new object: NgForOf updates its context, the @if inside must see it.
      fixture.componentInstance.items.set([{id: 1, name: 'b'}]);
      await fixture.whenStable();
      expect(text(fixture.nativeElement)).toEqual(['b']);
    });

    it('does not lose other dirty rows when one row throws during refresh', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @for (row of rows; track row.id) {
            <p>{{ check(row.label()) }}</p>
          }
        `,
      })
      class Cmp {
        rows = makeRows(10);
        check(label: string) {
          if (label === 'boom') throw new Error('boom');
          return label;
        }
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      const appRef = TestBed.inject(ApplicationRef);
      const rows = fixture.componentInstance.rows;

      // Row 2 is recorded first and throws, row 7 is recorded after it.
      rows[2].label.set('boom');
      rows[7].label.set('changed');
      expect(() => appRef.tick()).toThrowError(/boom/);

      rows[2].label.set('fine');
      await fixture.whenStable();
      expect(text(fixture.nativeElement)[2]).toBe('fine');
      expect(text(fixture.nativeElement)[7]).toBe('changed');
    });

    it('leaves @for contexts unchanged when the flag is off', async () => {
      @Component({
        template: `@for (item of items; track item; let c = $count) {
          <p>{{ item }}/{{ c }}</p>
        }`,
      })
      class Cmp {
        items = ['a'];
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      const context = fixture.debugElement.query((el) => el.name === 'p').context;
      expect(Object.keys(context)).not.toContain('readsCount');
    });
  });

  describe('@if and @switch', () => {
    it('refreshes only the branch when a signal read inside it changes', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          {{ log.record('component', show()) }}
          @if (show()) {
            <p>{{ log.record('if', count()) }}</p>
          }
        `,
      })
      class Cmp {
        log = new RenderLog();
        show = signal(true);
        count = signal(0);
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.count.set(1);
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelector('p').textContent).toBe('1');
      expect(cmp.log.total()).toBe(1);
      expect(cmp.log.counts.get('if')).toBe(1);
    });

    it('refreshes an @if branch when its alias changes', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `@if (user(); as u) {
          <p>{{ u.name }}</p>
        }`,
      })
      class Cmp {
        user = signal({name: 'Ada'});
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('p').textContent).toBe('Ada');

      fixture.componentInstance.user.set({name: 'Grace'});
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('p').textContent).toBe('Grace');
    });

    it('switches @switch cases and refreshes the active case on its own signals', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @switch (mode()) {
            @case ('a') {
              <p>a {{ value() }}</p>
            }
            @default {
              <p>other {{ value() }}</p>
            }
          }
        `,
      })
      class Cmp {
        mode = signal('a');
        value = signal(1);
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('p').textContent).toBe('a 1');

      fixture.componentInstance.value.set(2);
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('p').textContent).toBe('a 2');

      fixture.componentInstance.mode.set('b');
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('p').textContent).toBe('other 2');
    });

    it('keeps rows granular inside an @if block', async () => {
      enableGranularViews();

      @Component({
        changeDetection: ChangeDetectionStrategy.OnPush,
        template: `
          @if (rows(); as list) {
            @for (row of list; track row.id) {
              <p>{{ log.record(row.id, row.label()) }}</p>
            }
          }
        `,
      })
      class Cmp {
        log = new RenderLog();
        rows = signal(makeRows(20));
      }

      const fixture = TestBed.createComponent(Cmp);
      await fixture.whenStable();
      const cmp = fixture.componentInstance;
      cmp.log.reset();

      cmp.rows()[7].label.set('changed');
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelectorAll('p')[7].textContent).toBe('changed');
      expect(cmp.log.total()).toBe(1);
    });
  });
});

function text(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll('p')).map((p) => (p as HTMLElement).textContent!.trim());
}
