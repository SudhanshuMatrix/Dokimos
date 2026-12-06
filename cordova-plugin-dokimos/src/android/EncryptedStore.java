// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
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

/** AES-256-GCM records with fresh IVs, authenticated key names and atomic writes. */
final class EncryptedStore {
    private static final String ALIAS = "org.dokimos.exam.records.v1";
    private static final int LIMIT = 8 * 1024 * 1024;
    private final File directory;
    private final IndexedRecords indexed;

    EncryptedStore(Context context) throws IOException {
        directory = new File(context.getNoBackupFilesDir(), "dokimos");
        if (!directory.isDirectory() && !directory.mkdirs()) { throw new IOException("Cannot create encrypted storage"); }
        indexed = new IndexedRecords(new IndexedRecords.Store() {
            @Override public String get(String name) throws GeneralSecurityException, IOException { return readRecord(name); }
            @Override public void put(String name, String value) throws GeneralSecurityException, IOException { writeRecord(name, value); }
            @Override public void remove(String name) throws GeneralSecurityException, IOException { deleteRecord(name); }
        });
    }

    private SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) { return (SecretKey) store.getKey(ALIAS, null); }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private AtomicFile file(String name) throws GeneralSecurityException {
        if (name == null || name.isEmpty() || name.length() > 256 || name.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Storage key must contain 1-256 non-null characters");
        }
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(name.getBytes(StandardCharsets.UTF_8));
        StringBuilder filename = new StringBuilder();
        for (byte value : digest) { filename.append(String.format("%02x", value & 255)); }
        return new AtomicFile(new File(directory, filename.toString()));
    }

    synchronized void put(String name, String value) throws GeneralSecurityException, IOException { indexed.put(name, value); }

    synchronized void remove(String name) throws GeneralSecurityException, IOException { indexed.remove(name); }

    synchronized void clearPrefix(String prefix) throws GeneralSecurityException, IOException { indexed.clearPrefix(prefix); }

    synchronized String get(String name) throws GeneralSecurityException, IOException { return readRecord(name); }

    private void writeRecord(String name, String value) throws GeneralSecurityException, IOException {
        byte[] plain = value.getBytes(StandardCharsets.UTF_8);
        if (plain.length > LIMIT) { throw new IllegalArgumentException("Encrypted record exceeds 8 MiB"); }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        byte[] encrypted = cipher.doFinal(plain);
        byte[] iv = cipher.getIV();
        ByteBuffer record = ByteBuffer.allocate(2 + iv.length + encrypted.length);
        record.put((byte) 1).put((byte) iv.length).put(iv).put(encrypted);
        AtomicFile destination = file(name);
        FileOutputStream output = null;
        try {
            output = destination.startWrite();
            output.write(record.array());
            destination.finishWrite(output);
        } catch (IOException error) {
            destination.failWrite(output);
            throw error;
        }
    }

    private String readRecord(String name) throws GeneralSecurityException, IOException {
        AtomicFile source = file(name);
        if (!source.getBaseFile().exists() && !new File(source.getBaseFile().getPath() + ".bak").exists()) { return null; }
        byte[] bytes = source.readFully();
        if (bytes.length < 30 || bytes.length > LIMIT + 64) { throw new IOException("Invalid encrypted record"); }
        ByteBuffer record = ByteBuffer.wrap(bytes);
        if (record.get() != 1 || record.get() != 12) { throw new IOException("Unsupported encrypted record format"); }
        byte[] iv = new byte[12];
        record.get(iv);
        byte[] ciphertext = new byte[record.remaining()];
        record.get(ciphertext);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    private void deleteRecord(String name) throws GeneralSecurityException, IOException {
        AtomicFile target = file(name);
        target.delete();
        File base = target.getBaseFile();
        if (base.exists() || new File(base.getPath() + ".bak").exists() || new File(base.getPath() + ".new").exists()) {
            throw new IOException("Encrypted record deletion failed");
        }
    }
}
