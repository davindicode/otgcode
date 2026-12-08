import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import RefreshIcon from "~/components/RefreshIcon";
import { apiPost } from "~/lib/api";
import { copyText } from "~/lib/clipboard";
import { errorMessage } from "~/lib/errors";
import { formatSize } from "~/lib/format";
import { type FileEntry, type FileSession, useFileStore } from "~/stores/fileStore";
import { useTabsStore } from "~/stores/tabsStore";
import { useToastStore } from "~/stores/toastStore";
import Breadcrumbs from "./Breadcrumbs";
import FileList from "./FileList";

type Dialog =
  | { type: "newFolder" }
  | { type: "newFile" }
  | { type: "delete"; entry: FileEntry }
  | { type: "deleteMany"; entries: FileEntry[] }
  | { type: "info"; entry: FileEntry }
  | { type: "rename"; entry: FileEntry }
  | null;

// --- Single session view ---
function FileSessionView({ session }: { session: FileSession }) {
  const updateSession = useFileStore((s) => s.updateSession);
  const id = session.id;

  const [dialog, setDialog] = useState<Dialog>(null);
  const [inputValue, setInputValue] = useState("");

  const patch = useCallback((p: Partial<FileSession>) => updateSession(id, p), [id, updateSession]);

  // Returns an error message if the directory could not be loaded, else null.
  // On failure cwd is left unchanged, so the explorer stays on the current path.
  const loadDirectory = useCallback(
    async (dir: string, showHidden?: boolean): Promise<string | null> => {
      const hidden = showHidden ?? session.showHidden;
      patch({ loading: true });
      try {
        const res = await fetch(`/api/files/list?dir=${encodeURIComponent(dir)}&showHidden=${hidden}`);
        const data = await res.json();
        if (data.error) {
          patch({ loading: false });
          return data.error as string;
        }
        patch({ cwd: data.dir, entries: data.entries, loading: false });
        return null;
      } catch (err: unknown) {
        const message = errorMessage(err, "Could not reach the server");
        patch({ loading: false });
        return message;
      }
    },
    [id, session.showHidden],
  );

  const didInit = useRef(false);
  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    // A restored tab brings back its path but not its contents — a directory
    // listing has to be read fresh, so it is never persisted. Load either way;
    // "" lets the server pick the default directory for a brand new tab.
    loadDirectory(session.cwd).then((err) => {
      // A path from a past session can be gone by now (a cleaned /tmp, a
      // deleted branch worktree). Open on the default rather than an error.
      if (err && session.cwd) loadDirectory("");
    });
  }, []);

  const { cwd, entries, showHidden, loading } = session;
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const groupMenuRef = useRef<HTMLButtonElement>(null);

  // Upload state: queue of files with per-file progress
  interface UploadFile {
    name: string;
    size: number;
    status: "pending" | "uploading" | "done" | "error" | "cancelled";
    progress: number; // 0-100
    error?: string;
  }
  const [uploadQueue, setUploadQueue] = useState<UploadFile[]>([]);
  const uploadXhrs = useRef<Map<number, XMLHttpRequest>>(new Map());
  const cancelledIndices = useRef<Set<number>>(new Set());
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupMenu, setGroupMenu] = useState(false);
  // What a mutating op (move/rename/create) is doing, for as long as it
  // and its post-action reload run. Folded into `busy` so the explorer stays
  // frozen until the new tree is loaded — navigation can't slip in and then get
  // reset to cwd. It carries a label rather than a flag because moving
  // something large takes long enough that a frozen explorer with nothing to
  // say reads as the app having dropped the tap.
  const [opLabel, setOpLabel] = useState<string | null>(null);
  // Full paths of the entries whose delete is still running, which is the one
  // op that can take as long as the tree is deep. It marks its own rows and
  // leaves the rest of the explorer alone: freezing everything behind a single
  // label meant a recursive delete of anything large looked like a hang.
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  // Set while the explorer is being used to pick a destination for an entry.
  // `originCwd` is where the move started, so Cancel can put the user back.
  const [moveSource, setMoveSource] = useState<{ name: string; path: string; originCwd: string } | null>(null);
  const showToast = useToastStore((s) => s.show);
  const openViewer = useTabsStore((s) => s.openViewer);
  // Explorer is "busy" (frozen) whenever an upload is in flight, while its
  // done-display + post-upload refresh is pending (uploadQueue not yet cleared),
  // or while another op is reloading. This closes the window where the user
  // could navigate after an upload finished but before the tree refreshed.
  const busy = uploadQueue.length > 0 || opLabel !== null;

  // Run a mutating op with the explorer frozen, under `label`, until it (and
  // its reload) finish. Every write to the tree goes through here: the dialog
  // that asked for it closes first, so its button cannot be pressed twice, and
  // the explorer is both visibly busy and unclickable for the whole of it.
  const withBusy = async (label: string, fn: () => Promise<void>) => {
    setOpLabel(label);
    try {
      await fn();
    } finally {
      setOpLabel(null);
    }
  };

  // Reload the listing after an action changed it. A failure here is its own
  // problem: the action itself worked, it is reading the result that broke.
  const refresh = async () => {
    const err = await loadDirectory(cwd);
    if (err) showToast(err);
  };

  const fullPath = (name: string) => (cwd === "/" ? `/${name}` : `${cwd}/${name}`);

  const markDeleting = (paths: string[], on: boolean) =>
    setDeleting((prev) => {
      const next = new Set(prev);
      for (const path of paths) {
        if (on) next.add(path);
        else next.delete(path);
      }
      return next;
    });

  // Reload after an op that ran for a while, but only if the person is still
  // looking at the directory it ran in. They are free to walk the tree while
  // something is being deleted, and pulling them back to where they pressed
  // Delete is not a refresh. The live cwd is read from the store rather than
  // the closure, which still holds the one captured when the op started.
  const refreshIfStillIn = async (dir: string) => {
    if (useFileStore.getState().sessions[id]?.cwd === dir) await refresh();
  };

  const handleCopyPath = (entry: FileEntry) => {
    copyText(fullPath(entry.name));
  };

  const clickDownloadLink = (href: string, downloadName: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const triggerDownload = (entry: FileEntry) => {
    clickDownloadLink(`/api/files/download?path=${encodeURIComponent(fullPath(entry.name))}`, entry.name);
  };

  // Download one or more paths as a single .zip (folders included recursively).
  const triggerZipDownload = (paths: string[], zipName: string) => {
    const qs = paths.map((p) => `path=${encodeURIComponent(p)}`).join("&");
    clickDownloadLink(`/api/files/download-zip?${qs}&name=${encodeURIComponent(zipName)}`, zipName);
  };

  const handleDownload = (entry: FileEntry) => {
    if (entry.isDirectory) triggerZipDownload([fullPath(entry.name)], `${entry.name}.zip`);
    else triggerDownload(entry);
  };

  // --- Multi-select ---
  const exitSelectMode = () => {
    setSelectMode(false);
    setSelected(new Set());
    setGroupMenu(false);
  };

  const enterSelectMode = () => {
    setSelectMode(true);
    setSelected(new Set());
    setGroupMenu(false);
  };

  const toggleSelect = (entry: FileEntry) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(entry.name)) next.delete(entry.name);
      else next.add(entry.name);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected((prev) => (prev.size === entries.length ? new Set() : new Set(entries.map((e) => e.name))));
  };

  const selectedEntries = () => entries.filter((e) => selected.has(e.name));

  const handleGroupDownload = () => {
    const items = selectedEntries();
    if (items.length === 0) return;
    setGroupMenu(false);
    // Single file → direct download; otherwise (multiple items or any folder)
    // bundle everything into one recursive .zip.
    if (items.length === 1 && !items[0].isDirectory) {
      triggerDownload(items[0]);
    } else {
      triggerZipDownload(
        items.map((e) => fullPath(e.name)),
        `${cwd === "/" ? "download" : cwd.split("/").pop()}-selection.zip`,
      );
    }
  };

  const handleGroupDelete = () => {
    const items = selectedEntries();
    if (items.length === 0) return;
    setGroupMenu(false);
    setDialog({ type: "deleteMany", entries: items });
  };

  const handleOpen = async (entry: FileEntry) => {
    if (entry.isDirectory) {
      const err = await loadDirectory(fullPath(entry.name));
      if (err) showToast(err);
      return;
    }
    // Files open as their own tab. The explorer never becomes an editor, so
    // you keep your place in the tree while reading something.
    openViewer(fullPath(entry.name), session.id);
  };

  const handleNavigate = async (path: string) => {
    const err = await loadDirectory(path);
    if (err) {
      showToast(err);
      return; // navigation cancelled — stays on the current path
    }
    if (selectMode) exitSelectMode(); // selection is directory-specific
  };

  const handleGoUp = () => {
    if (cwd === "/") return;
    const parent = cwd.split("/").slice(0, -1).join("/") || "/";
    handleNavigate(parent);
  };

  const toggleHidden = async (val: boolean) => {
    patch({ showHidden: val });
    const err = await loadDirectory(cwd, val);
    if (err) showToast(err);
  };

  // --- Actions ---
  const handleNewFolder = () => {
    setInputValue("");
    setDialog({ type: "newFolder" });
  };
  const confirmNewFolder = async () => {
    const name = inputValue.trim();
    if (!name) return;
    setDialog(null);
    await withBusy(`Creating ${name}...`, async () => {
      try {
        await apiPost("/api/files/mkdir", { path: fullPath(name) });
        await refresh();
      } catch (err: unknown) {
        showToast(errorMessage(err, `Could not create "${name}"`));
      }
    });
  };

  const handleNewFile = () => {
    setInputValue("");
    setDialog({ type: "newFile" });
  };
  const confirmNewFile = async () => {
    const name = inputValue.trim();
    if (!name) return;
    setDialog(null);
    await withBusy(`Creating ${name}...`, async () => {
      try {
        await apiPost("/api/files/write", { path: fullPath(name), content: "" });
        await refresh();
      } catch (err: unknown) {
        showToast(errorMessage(err, `Could not create "${name}"`));
      }
    });
  };

  const handleDelete = (entry: FileEntry) => setDialog({ type: "delete", entry });
  /**
   * Delete a set of entries, one spinner each.
   *
   * They go together rather than in turn: every row then clears as its own
   * request lands, instead of the selection draining top to bottom while the
   * rest of it sits there looking stuck. No concurrency limit — a selection is
   * a handful of taps, and the browser's own cap on requests to one origin is
   * already the throttle. Uploads stay sequential for the opposite reason:
   * they are bandwidth-bound, and running them together only makes every
   * progress bar crawl.
   */
  const runDeletes = async (names: string[]) => {
    const dir = cwd;
    markDeleting(
      names.map((name) => fullPath(name)),
      true,
    );
    const refusals = (
      await Promise.all(
        names.map(async (name) => {
          try {
            await apiPost("/api/files/delete", { path: fullPath(name) });
            return null;
          } catch (err: unknown) {
            return errorMessage(err, `Could not delete "${name}"`);
          } finally {
            markDeleting([fullPath(name)], false);
          }
        }),
      )
    ).filter((reason): reason is string => reason !== null);
    // The first refusal is almost always the reason for all of them — one
    // unwritable directory — and is what the person can act on.
    if (refusals.length > 0) {
      showToast(
        refusals.length === names.length
          ? refusals[0]
          : `${refusals[0]} — ${refusals.length} of ${names.length} not deleted`,
      );
    }
    await refreshIfStillIn(dir);
  };

  const confirmDelete = async () => {
    if (dialog?.type !== "delete") return;
    const { name } = dialog.entry;
    setDialog(null);
    await runDeletes([name]);
  };

  const confirmDeleteMany = async () => {
    if (dialog?.type !== "deleteMany") return;
    const names = dialog.entries.map((entry) => entry.name);
    setDialog(null);
    // Select mode ends now rather than at the end: its selection is about to
    // stop existing, and the rows it covered are the ones wearing a spinner.
    exitSelectMode();
    await runDeletes(names);
  };

  const handleRename = (entry: FileEntry) => {
    setInputValue(entry.name);
    setDialog({ type: "rename", entry });
  };
  const confirmRename = async () => {
    if (dialog?.type !== "rename") return;
    const newName = inputValue.trim();
    const oldName = dialog.entry.name;
    setDialog(null);
    if (!newName || newName === oldName) return;
    await withBusy(`Renaming ${oldName}...`, async () => {
      try {
        await apiPost("/api/files/rename", { oldPath: fullPath(oldName), newPath: fullPath(newName) });
        await refresh();
      } catch (err: unknown) {
        showToast(errorMessage(err, `Could not rename to "${newName}"`));
      }
    });
  };

  const handleInfo = (entry: FileEntry) => setDialog({ type: "info", entry });

  // Move is a mode, not a dialog: the explorer itself becomes the destination
  // picker, so the user can browse to wherever they want it.
  const handleMove = (entry: FileEntry) => {
    setMoveSource({ name: entry.name, path: fullPath(entry.name), originCwd: cwd });
    setSelectMode(false);
    setSelected(new Set());
    setGroupMenu(false);
  };

  const cancelMove = async () => {
    const origin = moveSource?.originCwd;
    setMoveSource(null);
    // Put them back where the move started, as if nothing happened.
    if (origin && origin !== cwd) await loadDirectory(origin);
  };

  const confirmMove = async () => {
    if (!moveSource) return;
    await withBusy(`Moving ${moveSource.name}...`, async () => {
      try {
        await apiPost("/api/files/move", { sourcePath: moveSource.path, destDir: cwd });
        setMoveSource(null);
        await refresh();
        showToast(`Moved "${moveSource.name}" here`, "info");
      } catch (err: unknown) {
        showToast(errorMessage(err, "Move failed"));
      }
    });
  };

  // The same move without the mode: dropping a row on a folder you can
  // already see says where it is going, so there is nothing to pick.
  const moveInto = async (entry: FileEntry, destName: string) => {
    await withBusy(`Moving ${entry.name}...`, async () => {
      try {
        await apiPost("/api/files/move", { sourcePath: fullPath(entry.name), destDir: fullPath(destName) });
        await refresh();
        showToast(`Moved "${entry.name}" into "${destName}"`, "info");
      } catch (err: unknown) {
        showToast(errorMessage(err, "Move failed"));
      }
    });
  };

  const cancelUpload = (index: number) => {
    const xhr = uploadXhrs.current.get(index);
    if (xhr) {
      xhr.abort();
      uploadXhrs.current.delete(index);
    }
    cancelledIndices.current.add(index);
    setUploadQueue((q) =>
      q.map((f, i) => (i === index && f.status !== "done" ? { ...f, status: "cancelled", progress: 0 } : f)),
    );
  };

  // When all jobs reach a terminal status, briefly show the result, then refresh
  // the tree and clear the queue. The explorer stays frozen (busy) the whole
  // time: queue is non-empty during the delay, and opLabel covers the reload —
  // so navigation can't slip in and then get reset by the background refresh.
  useEffect(() => {
    if (uploadQueue.length === 0) return;
    const allDone = uploadQueue.every((f) => f.status === "done" || f.status === "error" || f.status === "cancelled");
    if (!allDone) return;
    // The per-row label is faint, truncated and about to be cleared, so the
    // reason an upload was refused has to be said somewhere that persists.
    const failures = uploadQueue.filter((f) => f.status === "error");
    if (failures.length > 0) {
      const reason = failures[0].error || "Upload failed";
      showToast(
        failures.length === uploadQueue.length
          ? reason
          : `${reason} — ${failures.length} of ${uploadQueue.length} failed`,
      );
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setOpLabel("Refreshing...");
      await loadDirectory(cwd); // load the new tree first, while still frozen
      if (cancelled) {
        setOpLabel(null);
        return;
      }
      uploadXhrs.current.clear();
      cancelledIndices.current.clear();
      setUploadQueue([]); // clear the queue only once the new tree is ready
      setOpLabel(null);
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [uploadQueue, showToast]);

  const CHUNK_SIZE = 80 * 1024 * 1024; // 80MB — under Cloudflare's 100MB limit

  /** Resolves with the server's refusal, or "" when the chunk landed. */
  const uploadChunk = (blob: Blob, uploadId: string, chunkIndex: number, index: number): Promise<string> => {
    return new Promise((resolve) => {
      const formData = new FormData();
      formData.append("uploadId", uploadId);
      formData.append("chunkIndex", String(chunkIndex));
      formData.append("chunk", blob);

      const xhr = new XMLHttpRequest();
      uploadXhrs.current.set(index, xhr);

      xhr.onload = () => {
        uploadXhrs.current.delete(index);
        let error = xhr.status >= 200 && xhr.status < 300 ? "" : `Upload failed (${xhr.status})`;
        try {
          error = JSON.parse(xhr.responseText).error || error;
        } catch {
          if (!error) error = "The server gave an unreadable reply";
        }
        resolve(error);
      };
      xhr.onerror = () => {
        uploadXhrs.current.delete(index);
        resolve("Network error");
      };
      xhr.onabort = () => {
        uploadXhrs.current.delete(index);
        resolve("Cancelled");
      };

      xhr.open("POST", "/api/files/upload-chunk");
      xhr.send(formData);
    });
  };

  const uploadFile = async (file: File, index: number, relativePath: string): Promise<void> => {
    if (cancelledIndices.current.has(index)) return;
    setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, status: "uploading" } : f)));

    // Small files: direct upload
    if (file.size <= CHUNK_SIZE) {
      return new Promise((resolve) => {
        const formData = new FormData();
        formData.append("dir", cwd);
        formData.append("relativePath", relativePath);
        formData.append("file", file);

        const xhr = new XMLHttpRequest();
        uploadXhrs.current.set(index, xhr);

        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const pct = Math.round((e.loaded / e.total) * 100);
            setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, progress: pct } : f)));
          }
        };
        xhr.onload = () => {
          uploadXhrs.current.delete(index);
          // A body that isn't JSON (a proxy's HTML error page) used to count as
          // success here, which is how a refused upload looked like a finished
          // one. Only a 2xx with no `error` is a success.
          let error = xhr.status >= 200 && xhr.status < 300 ? "" : `Upload failed (${xhr.status})`;
          try {
            error = JSON.parse(xhr.responseText).error || error;
          } catch {
            if (!error) error = "The server gave an unreadable reply";
          }
          setUploadQueue((q) =>
            q.map((f, i) =>
              i === index ? (error ? { ...f, status: "error", error } : { ...f, status: "done", progress: 100 }) : f,
            ),
          );
          resolve();
        };
        xhr.onerror = () => {
          uploadXhrs.current.delete(index);
          setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, status: "error", error: "Network error" } : f)));
          resolve();
        };
        xhr.onabort = () => {
          uploadXhrs.current.delete(index);
          resolve();
        };

        xhr.open("POST", "/api/files/upload");
        xhr.send(formData);
      });
    }

    // Large files: chunked upload
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    for (let c = 0; c < totalChunks; c++) {
      if (cancelledIndices.current.has(index)) {
        setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, status: "cancelled", progress: 0 } : f)));
        return;
      }
      const start = c * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, file.size);
      const blob = file.slice(start, end);

      const failure = await uploadChunk(blob, uploadId, c, index);
      if (failure) {
        const error = `${failure} (part ${c + 1} of ${totalChunks})`;
        setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, status: "error", error } : f)));
        return;
      }
      const pct = Math.round(((c + 1) / totalChunks) * 100);
      setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, progress: pct } : f)));
    }

    // Finalize: assemble chunks on server
    try {
      await apiPost("/api/files/upload-finalize", {
        uploadId,
        dir: cwd,
        fileName: file.name,
        relativePath,
        totalChunks,
      });
      setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, status: "done", progress: 100 } : f)));
    } catch (err: unknown) {
      const error = errorMessage(err, "Upload failed");
      setUploadQueue((q) => q.map((f, i) => (i === index ? { ...f, status: "error", error } : f)));
    }
  };

  // Core upload pipeline. Each item carries a relativePath so folder uploads
  // recreate their structure (relativePath is "name" for plain files, or
  // "folder/sub/file" for folder uploads / dropped directories).
  const startUploads = async (items: { file: File; relativePath: string }[]) => {
    if (items.length === 0) return;

    // Conflict check on the top-level name each item lands under (a folder's
    // first path segment, or the file name).
    const topLevel = [...new Set(items.map((it) => it.relativePath.split("/")[0]))];
    const existingNames = new Set(entries.map((e) => e.name));
    const conflicts = topLevel.filter((n) => existingNames.has(n));
    if (conflicts.length > 0) {
      const names = conflicts.join(", ");
      const msg =
        conflicts.length === 1
          ? `"${names}" already exists. Overwrite/merge?`
          : `${conflicts.length} items already exist (${names}). Overwrite/merge?`;
      if (!window.confirm(msg)) return;
    }

    const startIndex = uploadQueue.length;
    const newFiles: UploadFile[] = items.map((it) => ({
      name: it.relativePath,
      size: it.file.size,
      status: "pending" as const,
      progress: 0,
    }));
    setUploadQueue((prev) => [...prev, ...newFiles]);

    for (let i = 0; i < items.length; i++) {
      const idx = startIndex + i;
      if (!cancelledIndices.current.has(idx)) {
        await uploadFile(items[i].file, idx, items[i].relativePath);
      }
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const items = Array.from(files).map((f) => ({ file: f, relativePath: f.webkitRelativePath || f.name }));
    await startUploads(items);
    if (uploadInputRef.current) uploadInputRef.current.value = "";
    if (folderInputRef.current) folderInputRef.current.value = "";
  };

  // Recursively walk dropped filesystem entries into {file, relativePath} pairs
  // so dropped folders upload with their structure intact.
  const collectDroppedEntries = async (entries: FileSystemEntry[]): Promise<{ file: File; relativePath: string }[]> => {
    const out: { file: File; relativePath: string }[] = [];
    const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
      if (entry.isFile) {
        const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
        out.push({ file, relativePath: prefix + entry.name });
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        // readEntries returns at most ~100 per call; loop until it's drained.
        const readBatch = () => new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        for (let batch = await readBatch(); batch.length > 0; batch = await readBatch()) {
          for (const child of batch) await walk(child, `${prefix + entry.name}/`);
        }
      }
    };
    for (const entry of entries) await walk(entry, "");
    return out;
  };

  // Drag & drop upload. A dragenter/dragleave depth counter avoids flicker as
  // the pointer crosses child elements. Only reacts to dragged files.
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e) || busy) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const handleDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e) || busy) return;
    e.preventDefault();
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragging(false);
    }
  };
  const handleDrop = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (busy) return;

    // Capture filesystem entries synchronously — dataTransfer is cleared once
    // the handler returns, so getAsEntry() must run before any await.
    const entries: FileSystemEntry[] = [];
    for (const item of Array.from(e.dataTransfer.items)) {
      const entry = item.webkitGetAsEntry?.();
      if (entry) entries.push(entry);
    }
    if (entries.length > 0) {
      collectDroppedEntries(entries).then((items) => startUploads(items));
    } else {
      handleUpload(e.dataTransfer.files); // fallback when entries aren't exposed
    }
  };

  // By full path, so navigating into a sibling directory during a long delete
  // does not put a spinner on a different entry that happens to share a name.
  const deletingNames = new Set(entries.filter((e) => deleting.has(fullPath(e.name))).map((e) => e.name));

  return (
    <div
      className="relative flex-1 flex flex-col min-h-0"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <Breadcrumbs
        path={cwd}
        onNavigate={busy ? () => {} : handleNavigate}
        onGoUp={busy ? () => {} : handleGoUp}
        canGoUp={cwd !== "/" && !busy}
        disabled={busy}
      />

      {loading ? (
        <div className="flex flex-col items-center justify-center flex-1 text-ink-faint gap-2">
          <span className="spinner" aria-hidden="true" />
          <span className="text-sm">Loading...</span>
        </div>
      ) : (
        <FileList
          entries={entries}
          cwd={cwd}
          onOpen={handleOpen}
          onDelete={handleDelete}
          onInfo={handleInfo}
          onRename={handleRename}
          onDownload={handleDownload}
          onCopyPath={handleCopyPath}
          onMove={handleMove}
          onMoveInto={moveInto}
          moveMode={!!moveSource}
          movingName={moveSource && moveSource.originCwd === cwd ? moveSource.name : null}
          selectMode={selectMode}
          selectedNames={selected}
          deletingNames={deletingNames}
          onToggleSelect={toggleSelect}
          uploadQueue={uploadQueue}
          cancelUpload={cancelUpload}
          disabled={busy}
        />
      )}

      {/* What the explorer is doing while it is frozen. `pointer-events-none`
          because nothing here is to be pressed: the list and the toolbar are
          already blocked by `busy`, which stays the one thing deciding that. */}
      {opLabel && (
        <div className="absolute inset-x-0 top-0 z-40 flex justify-center pt-10 pointer-events-none">
          <span className="glass rounded-panel px-3 py-2 flex items-center gap-2 text-sm text-ink-dim" role="status">
            <span className="spinner spinner-sm" aria-hidden="true" />
            <span className="max-w-[60vw] truncate">{opLabel}</span>
          </span>
        </div>
      )}

      {/* Dialogs */}
      {dialog && (
        <div className="scrim fixed inset-0 z-50 flex items-center justify-center" onClick={() => setDialog(null)}>
          <div className="glass rounded-panel p-4 mx-4 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            {dialog.type === "newFolder" && (
              <>
                <h3 className="text-sm font-medium text-ink mb-3">New Folder</h3>
                <input
                  autoFocus
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && confirmNewFolder()}
                  placeholder="Folder name"
                  className="field mb-3 w-full px-3 py-2 text-sm"
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setDialog(null)}
                    className="px-3 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmNewFolder}
                    disabled={!inputValue.trim()}
                    className="px-3 py-1.5 text-sm relief-accent disabled:bg-control disabled:text-ink-faint text-white rounded-control transition-colors"
                  >
                    Create
                  </button>
                </div>
              </>
            )}
            {dialog.type === "newFile" && (
              <>
                <h3 className="text-sm font-medium text-ink mb-3">New File</h3>
                <input
                  autoFocus
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && confirmNewFile()}
                  placeholder="File name"
                  className="field mb-3 w-full px-3 py-2 text-sm"
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setDialog(null)}
                    className="px-3 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmNewFile}
                    disabled={!inputValue.trim()}
                    className="px-3 py-1.5 text-sm relief-accent disabled:bg-control disabled:text-ink-faint text-white rounded-control transition-colors"
                  >
                    Create
                  </button>
                </div>
              </>
            )}
            {dialog.type === "rename" && (
              <>
                <h3 className="text-sm font-medium text-ink mb-3">Rename</h3>
                <input
                  autoFocus
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && confirmRename()}
                  className="field mb-3 w-full px-3 py-2 text-sm"
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setDialog(null)}
                    className="px-3 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmRename}
                    disabled={!inputValue.trim() || inputValue.trim() === dialog.entry.name}
                    className="px-3 py-1.5 text-sm relief-accent disabled:bg-control disabled:text-ink-faint text-white rounded-control transition-colors"
                  >
                    Rename
                  </button>
                </div>
              </>
            )}
            {dialog.type === "delete" && (
              <>
                <h3 className="text-sm font-medium text-ink mb-2">Delete</h3>
                <p className="text-sm text-ink-muted mb-1">
                  Are you sure you want to delete <span className="text-ink font-medium">{dialog.entry.name}</span>?
                </p>
                {dialog.entry.isDirectory && (
                  <p className="text-xs text-yellow-400 mb-3">
                    This will recursively delete the folder and all its contents.
                  </p>
                )}
                {!dialog.entry.isDirectory && <div className="mb-3" />}
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setDialog(null)}
                    className="px-3 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmDelete}
                    className="px-3 py-1.5 text-sm relief-accent relief-danger text-white rounded-control transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </>
            )}
            {dialog.type === "deleteMany" &&
              (() => {
                const folderCount = dialog.entries.filter((e) => e.isDirectory).length;
                const n = dialog.entries.length;
                return (
                  <>
                    <h3 className="text-sm font-medium text-ink mb-2">Delete {n} items</h3>
                    <p className="text-sm text-ink-muted mb-1">
                      Are you sure you want to delete <span className="text-ink font-medium">{n}</span> selected item
                      {n === 1 ? "" : "s"}?
                    </p>
                    {folderCount > 0 && (
                      <p className="text-xs text-yellow-400 mb-3">
                        ⚠️ {folderCount} folder{folderCount === 1 ? "" : "s"} will be deleted recursively, including all
                        contents.
                      </p>
                    )}
                    {folderCount === 0 && <div className="mb-3" />}
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setDialog(null)}
                        className="px-3 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={confirmDeleteMany}
                        className="px-3 py-1.5 text-sm relief-accent relief-danger text-white rounded-control transition-colors"
                      >
                        Delete {n}
                      </button>
                    </div>
                  </>
                );
              })()}
            {dialog.type === "info" && (
              <>
                <h3 className="text-sm font-medium text-ink mb-3">File Info</h3>
                <table className="w-full text-sm">
                  <tbody>
                    {[
                      ["Name", dialog.entry.name],
                      ["Type", dialog.entry.isDirectory ? "Directory" : "File"],
                      ["Size", formatSize(dialog.entry.size)],
                      ["Modified", new Date(dialog.entry.modified).toLocaleString()],
                      ["Permissions", dialog.entry.permissions],
                      ["Path", fullPath(dialog.entry.name)],
                    ].map(([label, value]) => (
                      <tr key={label} className="border-b border-line/50">
                        <td className="py-1.5 pr-3 text-ink-dim whitespace-nowrap">{label}</td>
                        <td className="py-1.5 text-ink-muted break-all">{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="flex justify-end mt-3">
                  <button
                    onClick={() => setDialog(null)}
                    className="px-3 py-1.5 text-sm relief text-ink rounded-control transition-colors"
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* This explorer tab's control bar. It sits at the bottom, where the
          terminal's input box sits, so every tab type puts its controls in the
          same place. While picking a move destination the normal controls are
          replaced by the confirm/cancel pair. */}
      <div className="bar-edge flex items-center justify-between gap-2 px-3 py-1.5 bg-surface border-t border-line shrink-0 overflow-x-auto">
        {moveSource ? (
          <>
            <span className="min-w-0 truncate text-xs text-ink-dim">
              Moving <span className="font-medium text-ink">{moveSource.name}</span>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={confirmMove}
                disabled={busy || cwd === moveSource.originCwd}
                title={cwd === moveSource.originCwd ? "Browse to another folder first" : undefined}
                className="px-2 py-0.5 text-xs font-medium relief-accent text-white rounded-control transition-colors disabled:bg-control disabled:text-ink-faint disabled:pointer-events-none"
              >
                Move to this directory
              </button>
              <button
                type="button"
                onClick={cancelMove}
                disabled={busy}
                className="px-2 py-0.5 text-xs text-ink-muted hover:text-ink border border-line hover:border-line-strong rounded-control transition-colors disabled:pointer-events-none disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                onClick={handleNewFile}
                disabled={busy}
                className="p-1.5 text-ink-dim hover:text-ink disabled:text-ink-ghost disabled:pointer-events-none transition-colors"
                title="New file"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6M12 18v-6M9 15h6" />
                </svg>
              </button>
              <button
                onClick={handleNewFolder}
                disabled={busy}
                className="p-1.5 text-ink-dim hover:text-ink disabled:text-ink-ghost disabled:pointer-events-none transition-colors"
                title="New folder"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 11v6M9 14h6" />
                </svg>
              </button>
              <button
                onClick={() => uploadInputRef.current?.click()}
                disabled={busy}
                className="p-1.5 text-ink-dim hover:text-ink disabled:text-ink-ghost disabled:pointer-events-none transition-colors"
                title="Upload files"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5-5 5 5M12 15V3"
                  />
                </svg>
              </button>
              <button
                onClick={() => folderInputRef.current?.click()}
                disabled={busy}
                className="p-1.5 text-ink-dim hover:text-ink disabled:text-ink-ghost disabled:pointer-events-none transition-colors"
                title="Upload folder"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 11v5m-2.5-2.5L12 11l2.5 2.5" />
                </svg>
              </button>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleUpload(e.target.files)}
              />
              <input
                ref={(el) => {
                  folderInputRef.current = el;
                  // webkitdirectory isn't a typed React prop; set it imperatively.
                  if (el) {
                    el.setAttribute("webkitdirectory", "");
                    el.setAttribute("directory", "");
                  }
                }}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleUpload(e.target.files)}
              />
            </div>
            <div className="flex items-center gap-1 text-sm shrink-0">
              {selectMode && (
                <>
                  <span className="text-xs text-ink-dim tabular-nums">{selected.size} selected</span>
                  <button
                    onClick={toggleSelectAll}
                    className="px-2 py-0.5 text-xs text-ink-muted hover:text-ink border border-line rounded-control transition-colors"
                  >
                    {selected.size === entries.length && entries.length > 0 ? "None" : "All"}
                  </button>
                  <div>
                    <button
                      ref={groupMenuRef}
                      onClick={() => setGroupMenu((v) => !v)}
                      disabled={selected.size === 0}
                      aria-haspopup="menu"
                      aria-expanded={groupMenu}
                      className={`p-1 rounded-control transition-colors disabled:text-ink-ghost disabled:pointer-events-none ${
                        groupMenu ? "bg-hover text-ink" : "text-ink-dim hover:text-ink"
                      }`}
                      title="Actions on selected"
                    >
                      <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M10 6a2 2 0 110-4 2 2 0 010 4zm0 6a2 2 0 110-4 2 2 0 010 4zm0 6a2 2 0 110-4 2 2 0 010 4z" />
                      </svg>
                    </button>
                    {groupMenu && (
                      <>
                        <button
                          type="button"
                          className="fixed inset-0 z-40 cursor-default"
                          onClick={() => setGroupMenu(false)}
                          aria-label="Close menu"
                        />
                        {/* Upward, and through a portal, for the two reasons
                            `DropUpSelect` has: this bar is the bottom of the
                            pane, so a menu below the button is off the screen,
                            and the bar scrolls sideways — which clips the other
                            axis too, so an absolute menu inside it was cut away
                            whichever way it opened. */}
                        {createPortal(
                          <div
                            role="menu"
                            className="glass fixed z-[9999] min-w-[160px] rounded-panel py-1"
                            style={(() => {
                              const r = groupMenuRef.current?.getBoundingClientRect();
                              if (!r) return {};
                              return { right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 4 };
                            })()}
                          >
                            <button
                              onClick={handleGroupDownload}
                              className="w-full text-left px-3 py-2 text-sm text-ink-muted hover:bg-hover transition-colors"
                            >
                              Download
                            </button>
                            <button
                              onClick={handleGroupDelete}
                              className="w-full text-left px-3 py-2 text-sm text-red-400 hover:bg-hover transition-colors"
                            >
                              Delete
                            </button>
                          </div>,
                          document.body,
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
              <button
                onClick={() => {
                  if (selectMode) exitSelectMode();
                  refresh();
                }}
                disabled={busy}
                className="p-1.5 text-ink-dim hover:text-ink disabled:text-ink-ghost disabled:pointer-events-none transition-colors"
                title="Refresh"
                aria-label="Refresh files"
              >
                <RefreshIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectMode) exitSelectMode();
                  toggleHidden(!showHidden);
                }}
                disabled={busy}
                aria-pressed={showHidden}
                className={`px-2 py-0.5 text-xs border rounded-control transition-colors disabled:pointer-events-none disabled:opacity-50 ${
                  showHidden
                    ? "border-blue-500/70 bg-blue-500/20 text-blue-200"
                    : "border-line text-ink-dim hover:border-line-strong hover:text-ink"
                }`}
                title={`${showHidden ? "Hide" : "Show"} hidden files`}
              >
                Hidden
              </button>
              <button
                type="button"
                onClick={selectMode ? exitSelectMode : enterSelectMode}
                disabled={busy}
                className="relief rounded-control px-2 py-0.5 text-xs text-ink-muted transition-colors hover:text-ink disabled:pointer-events-none disabled:opacity-50"
              >
                {selectMode ? "Cancel" : "Select"}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Drag & drop upload overlay */}
      {dragging && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-blue-950/70 border-2 border-dashed border-blue-400 rounded-panel pointer-events-none">
          <div className="flex flex-col items-center gap-2 text-blue-200">
            <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 7.5 7.5 12M12 7.5V21"
              />
            </svg>
            <span className="text-sm font-medium">Drop files to upload</span>
            <span className="text-xs text-blue-300/80 truncate max-w-full">to {cwd}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// --- Main page ---
export default function FilesPage({ sessionId }: { sessionId: string }) {
  const session = useFileStore((s) => s.sessions[sessionId]);
  if (!session) return null;
  return <FileSessionView session={session} />;
}
