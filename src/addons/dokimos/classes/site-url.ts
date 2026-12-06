// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

/**
 * Never send examination credentials over cleartext except explicit loopback development.
 *
 * @param siteUrl
 */
export function assertDokimosSiteUrl(siteUrl: string): void {
    const url = new URL(siteUrl);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
        throw new Error('Dokimos requires an HTTPS institution URL. Plain HTTP is allowed only on localhost for development.');
    }
}
