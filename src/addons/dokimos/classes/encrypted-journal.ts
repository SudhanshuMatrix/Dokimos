// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { CoreDirectivesRegistry } from '@static/directives-registry';
import type { CoreEditorRichTextEditorComponent } from '@features/editor/components/rich-text-editor/rich-text-editor';

export type DokimosDraft = {
    revision: string;
    page: number;
    savedAt: number;
    answers: Record<string, string | boolean>;
};
export type DokimosEncryptedStore = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
};

/** Serialized, revision-aware writes prevent a late network acknowledgement deleting newer local input. */
export class DokimosEncryptedJournal {

    private pending: Promise<unknown> = Promise.resolve();

    constructor(private readonly store: DokimosEncryptedStore, private readonly key: string) {}

    /**
     * Snapshot text answers before network I/O; attachment bytes are handled by Moodle's file uploader.
     *
     * @param page Attempt page number.
     * @param answers Current form answer values.
     * @returns Persisted pending revision.
     */
    stage(page: number, answers: DokimosDraft['answers']): Promise<DokimosDraft> {
        const draft: DokimosDraft = {
            revision: crypto.randomUUID(), page, savedAt: Date.now(), answers: { ...answers },
        };

        return this.serialize(async () => {
            const pages = await this.read();
            pages[String(page)] = draft;
            await this.store.set(this.key, JSON.stringify(pages));

            return draft;
        });
    }

    /**
     * Clear exactly the revision acknowledged by Moodle, preserving edits made during a request.
     *
     * @param page Attempt page number.
     * @param revision Revision acknowledged by Moodle.
     * @returns Promise resolved when that revision is removed, if still current.
     */
    acknowledge(page: number, revision: string): Promise<void> {
        return this.serialize(async () => {
            const pages = await this.read();
            if (pages[String(page)]?.revision !== revision) {
                return;
            }
            delete pages[String(page)];
            if (Object.keys(pages).length) {
                await this.store.set(this.key, JSON.stringify(pages));
            } else {
                await this.store.remove(this.key);
            }
        });
    }

    /**
     * Read pending answers for one page without mixing data from another attempt.
     *
     * @param page Attempt page number.
     * @returns Pending revision, if one exists for that page.
     */
    recover(page: number): Promise<DokimosDraft | undefined> {
        return this.serialize(async () => (await this.read())[String(page)]);
    }

    /**
     * Purge only after confirmed final submission or explicit discard.
     *
     * @returns Promise resolved after the encrypted record is removed.
     */
    clear(): Promise<void> {
        return this.serialize(() => this.store.remove(this.key));
    }

    private async read(): Promise<Record<string, DokimosDraft>> {
        const raw = await this.store.get(this.key);
        if (!raw) {
            return {};
        }
        const pages: Record<string, DokimosDraft> = JSON.parse(raw);
        if (!pages || typeof pages !== 'object' || Array.isArray(pages)) {
            throw new Error('The local recovery record is invalid.');
        }

        return pages;
    }

    private serialize<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.pending.then(operation, operation);
        this.pending = result.catch(() => undefined);

        return result;
    }

}

/**
 * Restore rendered question controls and their Angular models, never hidden transport or authorization fields.
 *
 * @param form Current attempt form with freshly loaded server fields.
 * @param answers Pending answer values from this attempt's encrypted journal.
 */
export async function restoreDokimosAnswers(form: HTMLFormElement, answers: DokimosDraft['answers']): Promise<void> {
    const ionicSelector = 'ion-radio-group,ion-checkbox,ion-select,ion-input,ion-textarea';
    for (const element of Array.from(form.querySelectorAll<DokimosIonicControl>(ionicSelector))) {
        const name = element.name || element.getAttribute('name') || undefined;
        if (element.closest('core-rich-text-editor') || !canRestoreAnswer(name, answers) ||
                ('disabled' in element && element.disabled) || ('readonly' in element && element.readonly)) {
            continue;
        }
        const value = answers[name];
        if (element.tagName === 'ION-CHECKBOX') {
            const checkbox = element as HTMLIonCheckboxElement;
            checkbox.checked = value === true || value === 'true' || value === '1';
            checkbox.dispatchEvent(new CustomEvent('ionChange', {
                bubbles: true, composed: true, detail: { checked: checkbox.checked, value: checkbox.value },
            }));
        } else if (element.tagName === 'ION-RADIO-GROUP' || element.tagName === 'ION-SELECT') {
            const select = element as HTMLIonRadioGroupElement | HTMLIonSelectElement;
            if ('multiple' in select && select.multiple) {
                continue; // Moodle match/unit selections are scalar; do not guess an array from a serialized value.
            }
            const options = Array.from(select.querySelectorAll<HTMLIonRadioElement | HTMLIonSelectOptionElement>(
                'ion-radio,ion-select-option',
            ));
            const option = options.find(option => String(option.value) === String(value));
            if (option?.disabled || (!option && value !== '') || (options.length && options.every(option => option.disabled))) {
                continue;
            }
            // Keep the actual option type: Ionic compares number and string values differently.
            select.value = option ? option.value : '';
            select.dispatchEvent(new CustomEvent('ionChange', {
                bubbles: true, composed: true, detail: { value: select.value },
            }));
        } else {
            const input = element as HTMLIonInputElement | HTMLIonTextareaElement;
            if ('type' in input && input.type === 'password') {
                continue;
            }
            input.value = String(value);
            input.dispatchEvent(new CustomEvent('ionInput', {
                bubbles: true, composed: true, detail: { value: input.value },
            }));
        }
    }

    for (const element of Array.from(form.elements)) {
        const isField = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ||
            element instanceof HTMLSelectElement;
        if (!isField) {
            continue;
        }
        if (!canRestoreAnswer(element.name, answers) || element.disabled ||
                element.closest(ionicSelector + ',core-rich-text-editor') ||
                ('readOnly' in element && element.readOnly) ||
                (element instanceof HTMLInputElement &&
                    ['hidden', 'password', 'file', 'submit', 'button'].includes(element.type))) {
            continue;
        }
        const value = answers[element.name];
        if (element instanceof HTMLInputElement && element.type === 'radio') {
            element.checked = element.value === String(value);
        } else if (element instanceof HTMLInputElement && element.type === 'checkbox') {
            element.checked = value === true || value === 'true' || value === '1';
        } else {
            element.value = String(value);
        }
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
    }

    for (const element of Array.from(form.querySelectorAll('core-rich-text-editor'))) {
        const editor = CoreDirectivesRegistry.resolve<CoreEditorRichTextEditorComponent>(element);
        const name = editor?.name ?? element.querySelector<HTMLInputElement>('input[type="hidden"][name]')?.name;
        if (!canRestoreAnswer(name, answers) || editor?.control?.disabled) {
            continue;
        }
        if (!editor) {
            throw new Error('The answer editor is not ready for recovery.');
        }
        await editor.restoreFormValue(String(answers[editor.name]));
    }
}

type DokimosIonicControl = HTMLIonRadioGroupElement | HTMLIonCheckboxElement | HTMLIonSelectElement |
    HTMLIonInputElement | HTMLIonTextareaElement;

/**
 * Check ownership and exclude server state, attachment handles and secret fields even on custom controls.
 *
 * @param name Rendered field name.
 * @param answers Stored answer snapshot.
 * @returns Whether this field contains a recoverable answer.
 */
function canRestoreAnswer(name: string | undefined, answers: DokimosDraft['answers']): name is string {
    const protectedField = /(?:^|[:_])(?:sequencecheck|flagged|answerformat|attachments(?:_offline)?|draftid|itemid)$/i;
    const secretField = /(?:^|[:_])(?:sesskey|wstoken|token|password)$/i;

    return !!name && Object.prototype.hasOwnProperty.call(answers, name) &&
        ['string', 'boolean'].includes(typeof answers[name]) &&
        !protectedField.test(name) && !secretField.test(name);
}
