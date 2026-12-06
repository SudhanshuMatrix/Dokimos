// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.Set;
import java.util.TreeSet;

/** Index-first writes and deletion-first cleanup make account erasure safe to retry after a crash. */
final class IndexedRecords {
    static final String INDEX = "__native_key_index_v1";
    interface Store {
        String get(String key) throws GeneralSecurityException, IOException;
        void put(String key, String value) throws GeneralSecurityException, IOException;
        void remove(String key) throws GeneralSecurityException, IOException;
    }
    private final Store store;

    IndexedRecords(Store store) { this.store = store; }

    synchronized void put(String key, String value) throws GeneralSecurityException, IOException {
        validate(key);
        Set<String> names = readIndex();
        if (names.add(key)) {
            if (names.size() > 20000) { throw new IOException("Encrypted record index is full"); }
            store.put(INDEX, encode(names));
        }
        // An interrupted payload write leaves an indexed empty record, never unindexed private data.
        store.put(key, value);
    }

    synchronized void remove(String key) throws GeneralSecurityException, IOException {
        validate(key);
        Set<String> names = readIndex();
        store.remove(key);
        if (names.remove(key)) { saveIndex(names); }
    }

    synchronized void clearPrefix(String prefix) throws GeneralSecurityException, IOException {
        validate(prefix);
        Set<String> names = readIndex();
        Set<String> retained = new TreeSet<>(names);
        for (String name : names) {
            if (name.startsWith(prefix)) {
                store.remove(name);
                retained.remove(name);
            }
        }
        // Persist after deletion: interrupted cleanup retains keys so all leftovers can be retried.
        saveIndex(retained);
    }

    private void saveIndex(Set<String> names) throws GeneralSecurityException, IOException {
        if (names.isEmpty()) { store.remove(INDEX); }
        else { store.put(INDEX, encode(names)); }
    }

    private Set<String> readIndex() throws GeneralSecurityException, IOException {
        String value = store.get(INDEX);
        Set<String> names = new TreeSet<>();
        if (value == null) { return names; }
        int cursor = 0;
        while (cursor < value.length()) {
            int delimiter = value.indexOf(':', cursor);
            if (delimiter < 0 || delimiter - cursor > 3) { throw new IOException("Invalid encrypted record index"); }
            int length;
            try { length = Integer.parseInt(value.substring(cursor, delimiter)); }
            catch (NumberFormatException error) { throw new IOException("Invalid encrypted record index", error); }
            int end = delimiter + 1 + length;
            if (length < 1 || length > 256 || end > value.length()) { throw new IOException("Invalid indexed key length"); }
            String name = value.substring(delimiter + 1, end);
            try { validate(name); } catch (IllegalArgumentException error) { throw new IOException("Invalid indexed key", error); }
            names.add(name);
            if (names.size() > 20000) { throw new IOException("Encrypted record index exceeds capacity"); }
            cursor = end;
        }
        return names;
    }

    private static String encode(Set<String> names) {
        StringBuilder result = new StringBuilder();
        for (String name : names) { result.append(name.length()).append(':').append(name); }
        return result.toString();
    }

    private static void validate(String name) {
        if (name == null || name.isEmpty() || name.length() > 256 || name.indexOf('\0') >= 0 || name.equals(INDEX)) {
            throw new IllegalArgumentException("Invalid encrypted record key or prefix");
        }
    }
}
