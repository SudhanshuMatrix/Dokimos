// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Injector, NgModule } from '@angular/core';
import { ROUTES, Routes } from '@angular/router';
import { buildTabMainRoutes } from '@features/mainmenu/mainmenu-tab-routing.module';

/**
 * Keep Moodle quiz/profile routes in the examination tab's Ionic navigation stack.
 *
 * @param injector
 */
export function buildDokimosRoutes(injector: Injector): Routes {
    return buildTabMainRoutes(injector, {
        loadComponent: () => import('./pages/dashboard/dashboard'),
        data: { mainMenuTabRoot: 'examinations' },
    });
}

@NgModule({
    providers: [{ provide: ROUTES, multi: true, useFactory: buildDokimosRoutes, deps: [Injector] }],
})
export default class AddonDokimosLazyModule {}
