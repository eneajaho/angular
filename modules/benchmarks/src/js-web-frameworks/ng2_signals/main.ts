/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {
  enableProdMode,
  NgZone,
  ɵNoopNgZone,
  ɵprovideExperimentalGranularViewRefresh,
} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';

import {init} from './init';
import {JsWebFrameworksComponent} from './rows';

enableProdMode();
// `?granular` turns on the experimental granular view refresh, to compare both modes.
const granular = new URLSearchParams(location.search).has('granular');

bootstrapApplication(JsWebFrameworksComponent, {
  providers: [
    {provide: NgZone, useClass: ɵNoopNgZone},
    granular ? ɵprovideExperimentalGranularViewRefresh() : [],
  ],
}).then(init, (e) => console.error(e));
