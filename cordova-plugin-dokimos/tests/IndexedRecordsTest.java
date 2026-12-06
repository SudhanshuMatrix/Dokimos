// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

public final class IndexedRecordsTest {
    private static final class Store implements IndexedRecords.Store {
        final Map<String, String> data = new HashMap<>();
        String failPut;
        String failRemove;
        @Override public String get(String key) { return data.get(key); }
        @Override public void put(String key, String value) throws IOException {
            if (key.equals(failPut)) { throw new IOException("Simulated crash during write"); }
            data.put(key, value);
        }
        @Override public void remove(String key) throws IOException {
            if (key.equals(failRemove)) { throw new IOException("Simulated crash during deletion"); }
            data.remove(key);
        }
    }
    private static void check(boolean condition, String message) { if (!condition) { throw new AssertionError(message); } }
    public static void main(String[] args) throws Exception {
        Store store = new Store();
        IndexedRecords records = new IndexedRecords(store);
        records.put("dokimos:site-a:answers:1", "private-a");
        records.put("dokimos:site-b:answers:1", "private-b");
        records.put("dokimos:site-a:grant:1", "grant-a");
        records.clearPrefix("dokimos:site-a:");
        check(!store.data.containsKey("dokimos:site-a:answers:1"), "Site A answer removed");
        check(!store.data.containsKey("dokimos:site-a:grant:1"), "Site A grant removed");
        check(store.data.get("dokimos:site-b:answers:1").equals("private-b"), "Other site retained");
        store.failPut = IndexedRecords.INDEX;
        try { records.put("dokimos:new:answer", "secret"); } catch (IOException expected) { }
        check(!store.data.containsKey("dokimos:new:answer"), "Failed index write never leaves an unindexed secret");
        store.failPut = "dokimos:new:answer";
        try { records.put("dokimos:new:answer", "secret"); } catch (IOException expected) { }
        store.failPut = null;
        records.clearPrefix("dokimos:new:");
        check(!store.data.get(IndexedRecords.INDEX).contains("dokimos:new:"), "Interrupted payload write is safely cleaned up");
        records.put("dokimos:site-c:1", "one");
        records.put("dokimos:site-c:2", "two");
        store.failRemove = "dokimos:site-c:2";
        try { records.clearPrefix("dokimos:site-c:"); } catch (IOException expected) { }
        check(store.data.containsKey("dokimos:site-c:2"), "Unremoved record remains recoverable after failure");
        store.failRemove = null;
        new IndexedRecords(store).clearPrefix("dokimos:site-c:");
        check(!store.data.containsKey("dokimos:site-c:2"), "Cleanup resumes after a simulated process restart");
        records.put("dokimos:with:colon\nand newline", "value");
        records.clearPrefix("dokimos:with:");
        check(!store.data.containsKey("dokimos:with:colon\nand newline"), "Length-prefix format handles separator characters");
        boolean invalid = false;
        try { records.clearPrefix(""); } catch (IllegalArgumentException expected) { invalid = true; }
        check(invalid, "Empty prefix cannot erase all records");
        System.out.println("IndexedRecordsTest: 9 checks passed");
    }
}
