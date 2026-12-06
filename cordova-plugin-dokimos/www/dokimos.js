// SPDX-License-Identifier: Apache-2.0
'use strict';
var exec = require('cordova/exec');

function call(action, args) {
    return new Promise(function(resolve, reject) {
        exec(resolve, function(error) {
            var failure = new Error(typeof error === 'string' ? error : ((error && error.message) || 'Dokimos native operation failed'));
            if (error && error.code) { failure.code = error.code; }
            reject(failure);
        }, 'Dokimos', action, args || []);
    });
}

module.exports = {
    capabilities: function() { return call('capabilities'); },
    requestCameraPermission: function() { return call('requestCameraPermission'); },
    start: function(options) { return call('start', [options]); },
    stop: function() { return call('stop'); },
    pauseCamera: function() { return call('pauseCamera'); },
    resumeCamera: function() { return call('resumeCamera'); },
    setPreview: function(rect) { return call('setPreview', [rect]); },
    secureGet: function(key) { return call('secureGet', [key]); },
    secureSet: function(key, value) { return call('secureSet', [key, value]); },
    secureRemove: function(key) { return call('secureRemove', [key]); },
    secureClearPrefix: function(prefix) { return call('secureClearPrefix', [prefix]); },
    pendingEvents: function() { return call('pendingEvents'); },
    acknowledgeEvents: function(ids) { return call('acknowledgeEvents', [ids]); },
    subscribe: function(onEvent, onError) {
        exec(onEvent, onError, 'Dokimos', 'subscribe', []);
        return function() { return call('unsubscribe'); };
    }
};
