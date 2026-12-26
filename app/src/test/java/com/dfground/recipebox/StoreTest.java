package com.dfground.recipebox;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;

public class StoreTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void 保存した内容を_作り直したStoreで読める() throws Exception {
        assertNull(new Store(tmp.getRoot()).read());
        new Store(tmp.getRoot()).write("{\"a\":\"日本語\"}");
        new Store(tmp.getRoot()).write("{\"a\":\"2回目\"}");
        assertEquals("{\"a\":\"2回目\"}", new Store(tmp.getRoot()).read());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new Store(tmp.getRoot()).copyTo(out);
        assertEquals("{\"a\":\"2回目\"}", out.toString("UTF-8"));
    }

    @Test public void 書き込みに失敗しても_前の内容が残る() throws Exception {
        Store s = new Store(tmp.getRoot());
        s.write("前");
        assertThrows(IOException.class, () -> s.write(""));
        // 一時ファイルを作れない状態にする
        new File(tmp.getRoot(), "recipes.json.tmp").mkdir();
        assertThrows(IOException.class, () -> s.write("後"));
        assertEquals("前", s.read());
    }

    @Test public void 退避は新しい5つを残し_今のデータは変えない() throws Exception {
        Store s = new Store(tmp.getRoot());
        s.setAside("0");
        assertEquals(0, s.savedNames().length);
        for (int i = 1; i <= 7; i++) {
            s.write("内容" + i);
            s.setAside("2026-0" + i);
        }
        assertArrayEquals(new String[]{"2026-07", "2026-06", "2026-05", "2026-04", "2026-03"}, s.savedNames());
        assertEquals("内容3", s.readSaved("2026-03"));
        assertEquals("内容7", s.read());
        assertThrows(IOException.class, () -> s.readSaved("../recipes"));
    }
}
