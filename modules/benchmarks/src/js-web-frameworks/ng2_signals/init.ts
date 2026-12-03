/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {ApplicationRef, signal} from '@angular/core';

import {bindAction} from '../../util';

import {JsWebFrameworksComponent, RowData} from './rows';

function _random(max: number) {
  return Math.round(Math.random() * 1000) % max;
}

// Ids keep increasing across calls (as in the original js-framework-benchmark), so creating rows
// again replaces them instead of updating the labels of rows with the same ids.
let nextId = 1;

function buildData(count: number): Array<RowData> {
  const data: Array<RowData> = [];
  for (let i = 0; i < count; i++) {
    data.push({
      id: nextId++,
      label: signal(
        ADJECTIVES[_random(ADJECTIVES.length)] +
          ' ' +
          COLOURS[_random(COLOURS.length)] +
          ' ' +
          NOUNS[_random(NOUNS.length)],
      ),
    });
  }
  return data;
}

const ADJECTIVES = [
  'pretty',
  'large',
  'big',
  'small',
  'tall',
  'short',
  'long',
  'handsome',
  'plain',
  'quaint',
  'clean',
  'elegant',
  'easy',
  'angry',
  'crazy',
  'helpful',
  'mushy',
  'odd',
  'unsightly',
  'adorable',
  'important',
  'inexpensive',
  'cheap',
  'expensive',
  'fancy',
];
const COLOURS = [
  'red',
  'yellow',
  'blue',
  'green',
  'pink',
  'brown',
  'purple',
  'brown',
  'white',
  'black',
  'orange',
];
const NOUNS = [
  'table',
  'chair',
  'house',
  'bbq',
  'desk',
  'car',
  'pony',
  'cookie',
  'sandwich',
  'burger',
  'pizza',
  'mouse',
  'keyboard',
];

export function init(appRef: ApplicationRef) {
  let component: JsWebFrameworksComponent;

  function create1K() {
    component.data.set(buildData(1 * 1000));
    appRef.tick();
  }

  function create10K() {
    component.data.set(buildData(10 * 1000));
    appRef.tick();
  }

  function deleteAll() {
    component.data.set([]);
    appRef.tick();
  }

  function update() {
    const data = component.data();
    for (let i = 0; i < data.length; i += 10) {
      data[i].label.update((label) => label + ' !!!');
    }
    appRef.tick();
  }

  function updateOne() {
    const data = component.data();
    if (data.length > 0) {
      data[data.length >> 1].label.update((label) => label + ' !!!');
    }
    appRef.tick();
  }

  function swapRows() {
    const data = component.data().slice();
    if (data.length > 998) {
      const a = data[1];
      data[1] = data[998];
      data[998] = a;
    }
    component.data.set(data);
    appRef.tick();
  }

  component = appRef.components[0].instance;

  bindAction('#create1KRows', create1K);
  bindAction('#create10KRows', create10K);
  bindAction('#deleteAll', deleteAll);
  bindAction('#update', update);
  bindAction('#swap', swapRows);
  bindAction('#updateOne', updateOne);
}
