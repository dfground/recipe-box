package com.dfground.recipebox;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;

/**
 * アプリ専用フォルダへの保存。全データを1つのファイルに書く。
 * 書き終えてから名前を入れ替えるので、途中で落ちても前の内容が残る。
 * ファイル名を変えるとデータを引き継げなくなるので変えないこと。
 */
final class Store {
    private static final int KEEP_SAVED = 5;
    private final File main;
    private final File savedDir;

    Store(File dir) {
        main = new File(dir, "recipes.json");
        savedDir = new File(dir, "saved");
    }

    /** まだ何も保存していなければ null。読めないときは例外 */
    synchronized String read() throws IOException {
        return main.exists() ? readAll(new FileInputStream(main)) : null;
    }

    synchronized void write(String text) throws IOException {
        if (text == null || text.isEmpty()) throw new IOException("空の内容は保存しない");
        writeSafely(main, text.getBytes(StandardCharsets.UTF_8));
    }

    /** 今のファイルをそのまま渡す(書き出し用) */
    synchronized void copyTo(OutputStream out) throws IOException {
        Files.copy(main.toPath(), out);
    }

    /** 今のファイルを、中身が壊れていてもそのまま退避する。新しい5つを残す */
    synchronized void setAside(String name) throws IOException {
        if (!main.exists()) return;
        if (!savedDir.isDirectory() && !savedDir.mkdirs()) throw new IOException("退避先を作れない");
        writeSafely(savedFile(name), Files.readAllBytes(main.toPath()));
        String[] names = savedNames();
        for (int i = KEEP_SAVED; i < names.length; i++) Files.deleteIfExists(savedFile(names[i]).toPath());
    }

    /** 退避したデータの名前。新しい順 */
    synchronized String[] savedNames() {
        String[] files = savedDir.list((d, n) -> n.endsWith(".json"));
        if (files == null) return new String[0];
        Arrays.sort(files, (a, b) -> b.compareTo(a));
        for (int i = 0; i < files.length; i++) files[i] = files[i].substring(0, files[i].length() - 5);
        return files;
    }

    synchronized String readSaved(String name) throws IOException {
        return readAll(new FileInputStream(savedFile(name)));
    }

    private File savedFile(String name) throws IOException {
        if (!name.matches("[0-9-]+")) throw new IOException("名前が正しくない");
        return new File(savedDir, name + ".json");
    }

    private static void writeSafely(File to, byte[] data) throws IOException {
        File tmp = new File(to.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(data);
            out.getFD().sync();
        }
        Files.move(tmp.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    static String readAll(InputStream in) throws IOException {
        try (InputStream from = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = from.read(buf)) > 0; ) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
