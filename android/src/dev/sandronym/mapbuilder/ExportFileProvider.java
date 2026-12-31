package dev.sandronym.mapbuilder;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Lightweight zero-dependency ContentProvider for sharing exported ZIP/PNG/SVG files
 * from cacheDir/exports via Android's native Share Sheet (Intent.ACTION_SEND).
 */
public final class ExportFileProvider extends ContentProvider {
    public static final String AUTHORITY = "dev.sandronym.mapbuilder.provider";

    @Override
    public boolean onCreate() {
        return true;
    }

    private File resolveFile(Uri uri) throws FileNotFoundException {
        if (getContext() == null) throw new FileNotFoundException("No context");
        String seg = uri.getLastPathSegment();
        if (seg == null || seg.contains("..") || seg.contains("/")) {
            throw new FileNotFoundException("Invalid export path");
        }
        File dir = new File(getContext().getCacheDir(), "exports");
        File f = new File(dir, seg);
        if (!f.exists() || !f.isFile()) {
            throw new FileNotFoundException("Missing file: " + seg);
        }
        return f;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(resolveFile(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String seg = uri.getLastPathSegment();
        if (seg != null && seg.endsWith(".zip")) return "application/zip";
        if (seg != null && seg.endsWith(".png")) return "image/png";
        if (seg != null && seg.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File f = resolveFile(uri);
            String[] cols = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor cursor = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
            }
            cursor.addRow(row);
            return cursor;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
