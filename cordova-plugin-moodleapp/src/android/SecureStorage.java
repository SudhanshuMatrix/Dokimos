// (C) Copyright 2015 Moodle Pty Ltd.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package com.moodle.moodlemobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;
import org.apache.cordova.CordovaPlugin;
import org.apache.cordova.CallbackContext;

/**
 * Dokimos modification: preserve the upstream JS API without requiring Firebase push.
 * Token records are AES-256-GCM encrypted with a distinct Android Keystore key.
 * This application ID has a separate Android sandbox; upstream Sodium ciphertext
 * is not imported or silently treated as plaintext. Sign in again after migration.
 */
public class SecureStorage extends CordovaPlugin {
    private static final String KEY_ALIAS = "org.dokimos.exam.tokens.v1";
    private static final String PREFIX = "dokimos:v1:";
    private static final int MAX_VALUE_BYTES = 1024 * 1024;

    @Override
    public boolean execute(String action, JSONArray args, CallbackContext callback) {
        if (!action.equals("get") && !action.equals("store") && !action.equals("delete") && !action.equals("deleteCollection")) {
            return false;
        }
        this.cordova.getThreadPool().execute(() -> perform(action, args, callback));
        return true;
    }

    private synchronized void perform(String action, JSONArray args, CallbackContext callback) {
        try {
            switch (action) {
                case "get":
                    callback.success(get(args.getJSONArray(0), args.getString(1)));
                    break;
                case "store":
                    store(args.getJSONObject(0), args.getString(1));
                    callback.success();
                    break;
                case "delete":
                    delete(args.getJSONArray(0), args.getString(1));
                    callback.success();
                    break;
                case "deleteCollection":
                    commit(preferences(args.getString(0)).edit().clear());
                    callback.success();
                    break;
                default:
                    throw new IllegalArgumentException("Unknown storage operation");
            }
        } catch (Exception error) {
            // Never log tokens, plaintext, ciphertext or collection contents.
            callback.error("Secure token storage failed. Device credentials may need to be restored or sign-in repeated.");
        }
    }

    private JSONObject get(JSONArray names, String collection) throws GeneralSecurityException, IOException, JSONException {
        SharedPreferences preferences = preferences(collection);
        JSONObject result = new JSONObject();
        for (int i = 0; i < names.length(); i++) {
            String name = validName(names.getString(i));
            String record = preferences.getString(name, null);
            if (record != null) { result.put(name, decrypt(record, collection + "\0" + name)); }
        }
        return result;
    }

    private void store(JSONObject data, String collection) throws GeneralSecurityException, IOException, JSONException {
        SharedPreferences.Editor editor = preferences(collection).edit();
        JSONArray names = data.names();
        if (names == null) { return; }
        for (int i = 0; i < names.length(); i++) {
            String name = validName(names.getString(i));
            editor.putString(name, encrypt(data.getString(name), collection + "\0" + name));
        }
        commit(editor);
    }

    private void delete(JSONArray names, String collection) throws GeneralSecurityException, IOException, JSONException {
        SharedPreferences.Editor editor = preferences(collection).edit();
        for (int i = 0; i < names.length(); i++) { editor.remove(validName(names.getString(i))); }
        commit(editor);
    }

    private static void commit(SharedPreferences.Editor editor) throws IOException {
        if (!editor.commit()) { throw new IOException("Secure token record could not be persisted"); }
    }

    private static String validName(String name) {
        if (name == null || name.isEmpty() || name.length() > 256 || name.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Invalid secure storage name");
        }
        return name;
    }

    private SharedPreferences preferences(String collection) throws GeneralSecurityException {
        validName(collection);
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(collection.getBytes(StandardCharsets.UTF_8));
        StringBuilder suffix = new StringBuilder();
        for (byte value : digest) { suffix.append(String.format("%02x", value & 255)); }
        return cordova.getActivity().getApplicationContext().getSharedPreferences("dokimos_secure_v1_" + suffix, Context.MODE_PRIVATE);
    }

    private SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) { return (SecretKey) store.getKey(KEY_ALIAS, null); }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private String encrypt(String value, String aad) throws GeneralSecurityException, IOException {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_VALUE_BYTES) { throw new IllegalArgumentException("Token record too large"); }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        byte[] ciphertext = cipher.doFinal(bytes);
        byte[] iv = cipher.getIV();
        ByteBuffer record = ByteBuffer.allocate(iv.length + ciphertext.length);
        record.put(iv).put(ciphertext);
        return PREFIX + Base64.encodeToString(record.array(), Base64.NO_WRAP);
    }

    private String decrypt(String value, String aad) throws GeneralSecurityException, IOException {
        if (!value.startsWith(PREFIX)) { throw new IOException("Unsupported token format"); }
        byte[] bytes = Base64.decode(value.substring(PREFIX.length()), Base64.NO_WRAP);
        if (bytes.length < 28 || bytes.length > MAX_VALUE_BYTES + 28) { throw new IOException("Invalid token record"); }
        ByteBuffer record = ByteBuffer.wrap(bytes);
        byte[] iv = new byte[12];
        record.get(iv);
        byte[] ciphertext = new byte[record.remaining()];
        record.get(ciphertext);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }
}
