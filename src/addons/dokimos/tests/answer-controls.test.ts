// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { AfterViewInit, Component } from '@angular/core';
import { FormControl, FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { mockSingleton, renderComponent, requireElement, TestingComponentFixture } from '@/testing/utils';
import { CoreEditorBaseComponent } from '@features/editor/classes/base-editor-component';
import { CoreEditorRichTextEditorComponent } from '@features/editor/components/rich-text-editor/rich-text-editor';
import { CoreEditorService } from '@features/editor/services/editor';
import { CoreEditorOffline } from '@features/editor/services/editor-offline';
import { CoreSites } from '@services/sites';
import { CoreDirectivesRegistry } from '@static/directives-registry';
import { CoreDom } from '@static/dom';
import { restoreDokimosAnswers } from '../classes/encrypted-journal';

@Component({
    imports: [FormsModule, IonicModule],
    template: `
        <form>
            <ion-radio-group name="q1:1_answer" [(ngModel)]="single" [ngModelOptions]="{standalone: true}">
                <ion-radio [value]="1">One</ion-radio><ion-radio [value]="2">Two</ion-radio>
                <input type="hidden" name="q1:1_answer" [value]="single">
            </ion-radio-group>
            <ion-checkbox name="q1:2_choice0" [(ngModel)]="checked" [ngModelOptions]="{standalone: true}">
                Choice
            </ion-checkbox>
            <input type="hidden" name="q1:2_choice0" [value]="checked">
            <ion-select name="q1:3_sub0" [(ngModel)]="selected" [ngModelOptions]="{standalone: true}">
                <ion-select-option value="old">Old</ion-select-option>
                <ion-select-option value="new">New</ion-select-option>
            </ion-select>
            <input type="hidden" name="q1:3_sub0" [value]="selected">
            <ion-input name="q1:4_answer" [(ngModel)]="text" [ngModelOptions]="{standalone: true}" />
            <ion-textarea name="q1:5_answer" [(ngModel)]="essay" [ngModelOptions]="{standalone: true}" />
            <ion-input type="password" name="secret" [(ngModel)]="secret" [ngModelOptions]="{standalone: true}" />
            <ion-input name="sesskey" [(ngModel)]="sessionKey" [ngModelOptions]="{standalone: true}" />
            <ion-input name="locked" [disabled]="true" [(ngModel)]="locked" [ngModelOptions]="{standalone: true}" />
            <input type="hidden" name="q1:1_:sequencecheck" value="7">
            <input type="hidden" name="q1:5_answer:itemid" value="501">
        </form>
    `,
})
class IonicAnswersTestComponent {

    single = 1;
    checked = false;
    selected = 'old';
    text = 'server text';
    essay = 'server essay';
    secret = 'current secret';
    sessionKey = 'current session';
    locked = 'read-only answer';

}

/** A rendered editor implementation isolates the real editor/form bridge from toolbar and media behavior. */
@Component({ template: '<div class="rendered-answer" [innerHTML]="value"></div>' })
class RecoveryEditorComponent extends CoreEditorBaseComponent implements AfterViewInit {

    value = '';

    /** @inheritdoc */
    ngAfterViewInit(): void { this.onReadyPromise.resolve(); }

    /** @inheritdoc */
    setContent(value: string): void { this.value = value; }

}

@Component({
    imports: [IonicModule, CoreEditorRichTextEditorComponent],
    template: `<ion-content><form>
        <core-rich-text-editor name="q1:6_answer" [control]="answer" [autoSave]="false" />
        <input type="hidden" name="q1:6_answer:itemid" value="501">
    </form></ion-content>`,
})
class RichAnswerTestComponent {

    answer = new FormControl<string | undefined | null>('<p>Server answer</p>');

}

describe('recovery through actual Ionic Angular value accessors', () => {
    let fixture: TestingComponentFixture<IonicAnswersTestComponent>;
    let form: HTMLFormElement;

    beforeEach(async () => {
        fixture = await renderComponent(IonicAnswersTestComponent);
        form = requireElement<HTMLFormElement>(fixture, 'form');
    });

    afterEach(() => fixture?.destroy());

    it('updates choice models and their hidden transport values, preserving numeric radio option types', async () => {
        await restoreDokimosAnswers(form, { 'q1:1_answer': '2', 'q1:2_choice0': 'true', 'q1:3_sub0': 'new' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.single).toBe(2);
        expect(fixture.componentInstance.checked).toBe(true);
        expect(fixture.componentInstance.selected).toBe('new');
        expect(form.querySelector<HTMLInputElement>('input[name="q1:1_answer"]')?.value).toBe('2');
        expect(form.querySelector<HTMLInputElement>('input[name="q1:2_choice0"]')?.value).toBe('true');
        expect(form.querySelector<HTMLInputElement>('input[name="q1:3_sub0"]')?.value).toBe('new');
    });

    it('restores text models through ionInput and handles saved false checkbox values', async () => {
        fixture.componentInstance.checked = true;
        fixture.detectChanges();
        await fixture.whenStable();
        await restoreDokimosAnswers(form, { 'q1:4_answer': 'saved text', 'q1:5_answer': 'saved essay', 'q1:2_choice0': 'false' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.text).toBe('saved text');
        expect(fixture.componentInstance.essay).toBe('saved essay');
        expect(fixture.componentInstance.checked).toBe(false);
    });

    it('preserves secrets, server sequence fields, attachment IDs, disabled answers and unknown choice values', async () => {
        await restoreDokimosAnswers(form, {
            'secret': 'stale secret', 'sesskey': 'stale session', 'locked': 'modified',
            'q1:1_:sequencecheck': '1', 'q1:5_answer:itemid': '999', 'q1:1_answer': 'not-an-option',
        });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.secret).toBe('current secret');
        expect(fixture.componentInstance.sessionKey).toBe('current session');
        expect(fixture.componentInstance.locked).toBe('read-only answer');
        expect(fixture.componentInstance.single).toBe(1);
        expect(form.querySelector<HTMLInputElement>('input[name="q1:1_:sequencecheck"]')?.value).toBe('7');
        expect(form.querySelector<HTMLInputElement>('input[name="q1:5_answer:itemid"]')?.value).toBe('501');
    });
});

describe('rich-text recovery through the real editor and FormControl', () => {
    let fixture: TestingComponentFixture<RichAnswerTestComponent>;
    let form: HTMLFormElement;

    beforeEach(async () => {
        mockSingleton(CoreEditorService, { getEditorComponentClass: async () => RecoveryEditorComponent });
        mockSingleton(CoreEditorOffline, { saveDraft: jest.fn().mockResolvedValue(undefined) });
        mockSingleton(CoreSites, { isLoggedIn: () => false, getCurrentSite: () => undefined });
        jest.spyOn(CoreDom, 'getContentHeight').mockResolvedValue(0);
        fixture = await renderComponent(RichAnswerTestComponent);
        form = requireElement<HTMLFormElement>(fixture, 'form');
    });

    afterEach(() => fixture?.destroy());

    it('restores rendered HTML and the actual Angular control without writing a plaintext editor draft', async () => {
        const onInput = jest.fn(() => fixture.componentInstance.answer.value);
        form.addEventListener('coreEditorInput', onInput);
        await restoreDokimosAnswers(form, {
            'q1:6_answer': '<p>Recovered <strong>essay</strong></p>', 'q1:6_answer:itemid': '999',
        });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.answer.value).toBe('<p>Recovered <strong>essay</strong></p>');
        expect(fixture.componentInstance.answer.dirty).toBe(true);
        expect(form.querySelector('.rendered-answer')?.textContent).toBe('Recovered essay');
        expect(form.querySelector<HTMLInputElement>('input[name="q1:6_answer"]')?.value)
            .toBe('<p>Recovered <strong>essay</strong></p>');
        expect(form.querySelector<HTMLInputElement>('input[name="q1:6_answer:itemid"]')?.value).toBe('501');
        expect(onInput.mock.results[0].value).toBe('<p>Recovered <strong>essay</strong></p>');
        expect(CoreEditorOffline.saveDraft).not.toHaveBeenCalled();
    });

    it('bubbles actual editor changes only after the form control contains the new response', async () => {
        const editor = CoreDirectivesRegistry.require<CoreEditorRichTextEditorComponent>(
            requireElement<HTMLElement>(fixture, 'core-rich-text-editor'),
        );
        const onInput = jest.fn(() => fixture.componentInstance.answer.value);
        form.addEventListener('coreEditorInput', onInput);
        const implementation = editor.dynamicComponent().instance as RecoveryEditorComponent;
        implementation.onChange?.('<p>New typed answer</p>');

        expect(fixture.componentInstance.answer.value).toBe('<p>New typed answer</p>');
        expect(onInput.mock.results[0].value).toBe('<p>New typed answer</p>');
        expect(CoreEditorOffline.saveDraft).not.toHaveBeenCalled();
    });
});
