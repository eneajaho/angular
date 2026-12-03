/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  signal,
  WritableSignal,
} from '@angular/core';

export interface RowData {
  id: number;
  label: WritableSignal<string>;
}

/**
 * Signal-based version of the js-web-frameworks benchmark: an `OnPush` component whose rows read
 * their label from a signal. Used to compare the default change detection with the experimental
 * granular view refresh (`?granular` in the URL).
 */
@Component({
  selector: 'js-web-frameworks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table class="table table-hover table-striped test-data">
      <tbody>
        @for (item of data(); track item.id) {
          <tr [class.danger]="item.id === selected()">
            <td class="col-md-1">{{ item.id }}</td>
            <td class="col-md-4">
              <a href="#" (click)="select(item.id); $event.preventDefault()">{{ item.label() }}</a>
            </td>
            <td class="col-md-1">
              <a href="#" (click)="delete(item.id); $event.preventDefault()">
                <span class="glyphicon glyphicon-remove" aria-hidden="true"></span>
              </a>
            </td>
            <td class="col-md-6"></td>
          </tr>
        }
      </tbody>
    </table>
  `,
})
export class JsWebFrameworksComponent {
  data = signal<RowData[]>([]);
  selected = signal<number | null>(null);

  constructor(private _appRef: ApplicationRef) {}

  select(itemId: number) {
    this.selected.set(itemId);
    this._appRef.tick();
  }

  delete(itemId: number) {
    this.data.update((data) => data.filter((row) => row.id !== itemId));
    this._appRef.tick();
  }
}
