// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { NgModule, provideAppInitializer } from '@angular/core';
import { Routes } from '@angular/router';
import { CoreMainMenuRoutingModule } from '@features/mainmenu/mainmenu-routing.module';
import { CoreMainMenuTabRoutingModule } from '@features/mainmenu/mainmenu-tab-routing.module';
import { CoreMainMenuDelegate } from '@features/mainmenu/services/mainmenu-delegate';
import { AddonModQuizAccessRuleDelegate } from '@addons/mod/quiz/services/access-rules-delegate';
import { DokimosAccessHandler, DokimosMainMenuHandler } from './services/handlers';

const children: Routes = [{ path: 'examinations', loadChildren: () => import('./dokimos-lazy.module') }];
const routes: Routes = [
    ...children,
    { path: 'dokimos-exam/:courseId/:cmId', loadComponent: () => import('./pages/instructions/instructions') },
    { path: 'dokimos-preflight/:courseId/:cmId', loadComponent: () => import('./pages/preflight/preflight') },
];

@NgModule({
    imports: [
        CoreMainMenuTabRoutingModule.forChild(routes),
        CoreMainMenuRoutingModule.forChild({ children }),
    ],
    providers: [provideAppInitializer(() => {
        CoreMainMenuDelegate.registerHandler(DokimosMainMenuHandler.instance);
        AddonModQuizAccessRuleDelegate.registerHandler(DokimosAccessHandler.instance);
    })],
})
export class AddonDokimosModule {}
