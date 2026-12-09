package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func inList(s string, list ...string) bool {
	for _, v := range list {
		if s == v {
			return true
		}
	}
	return false
}

// determineFileType — категория файла для сортировки и иконок.
func determineFileType(contentType, filename string) string {
	ext := strings.ToLower(filepath.Ext(filename))
	ct := strings.ToLower(contentType)
	switch {
	case strings.HasPrefix(ct, "image/") || inList(ext, ".jpg", ".jpeg", ".jfif", ".png", ".gif", ".webp", ".svg", ".bmp", ".avif", ".ico"):
		return "image"
	case strings.HasPrefix(ct, "video/") || inList(ext, ".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v", ".ogv", ".3gp"):
		return "video"
	case strings.HasPrefix(ct, "audio/") || inList(ext, ".mp3", ".wav", ".ogg", ".oga", ".flac", ".m4a", ".aac", ".opus"):
		return "audio"
	case ext == ".pdf" || ct == "application/pdf":
		return "pdf"
	case inList(ext, ".doc", ".docx", ".docm", ".dotx", ".rtf", ".odt", ".pages"):
		return "word"
	case inList(ext, ".xls", ".xlsx", ".xlsm", ".xlsb", ".ods", ".csv", ".tsv", ".numbers"):
		return "excel"
	case inList(ext, ".ppt", ".pptx", ".pptm", ".ppsx", ".potx", ".odp", ".key"):
		return "ppt"
	case isTextExt(ext) || strings.HasPrefix(ct, "text/"):
		return "text"
	case inList(ext, ".zip", ".rar", ".7z", ".gz", ".tar", ".bz2", ".xz", ".jar"):
		return "archive"
	}
	return "other"
}

func isTextExt(ext string) bool {
	return inList(ext, ".txt", ".text", ".md", ".markdown", ".log", ".json", ".xml", ".yml", ".yaml",
		".ini", ".cfg", ".conf", ".env", ".srt", ".vtt", ".html", ".htm", ".css", ".scss", ".less",
		".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".go", ".py", ".java", ".kt", ".kts", ".c", ".h",
		".cpp", ".hpp", ".cc", ".cs", ".rs", ".rb", ".php", ".sh", ".bash", ".bat", ".ps1", ".sql",
		".swift", ".toml", ".gradle", ".properties", ".vue", ".svelte", ".lua", ".pl", ".r", ".dart", ".hs")
}

// previewMimeByExt — чем отдавать файл в /preview, чтобы браузер/фронт
// получил корректный тип независимо от того, что прислал клиент при загрузке.
var previewMimeByExt = map[string]string{
	".pdf":  "application/pdf",
	".svg":  "image/svg+xml",
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
	".mp4":  "video/mp4",
	".webm": "video/webm",
	".mov":  "video/quicktime",
	".m4v":  "video/mp4",
	".ogv":  "video/ogg",
	".mp3":  "audio/mpeg",
	".wav":  "audio/wav",
	".ogg":  "audio/ogg",
	".oga":  "audio/ogg",
	".flac": "audio/flac",
	".m4a":  "audio/mp4",
	".aac":  "audio/aac",
	".opus": "audio/ogg",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".docm": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".doc":  "application/msword",
	".rtf":  "application/rtf",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".xlsm": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".xls":  "application/vnd.ms-excel",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".pptm": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".ppt":  "application/vnd.ms-powerpoint",
	".zip":  "application/zip",
	".jar":  "application/zip",
	".json": "application/json",
	// чужой HTML/XML не исполняем на своём origin — отдаём как текст,
	// а френт рисует его в песочнице iframe
	".html":     "text/plain; charset=utf-8",
	".htm":      "text/plain; charset=utf-8",
	".xml":      "text/plain; charset=utf-8",
	".md":       "text/plain; charset=utf-8",
	".markdown": "text/plain; charset=utf-8",
	".csv":      "text/plain; charset=utf-8",
	".tsv":      "text/plain; charset=utf-8",
}

func previewContentType(f FileMeta) string {
	ext := strings.ToLower(filepath.Ext(f.Name))
	if mt, ok := previewMimeByExt[ext]; ok {
		return mt
	}
	if isTextExt(ext) {
		return "text/plain; charset=utf-8"
	}
	ct := f.ContentType
	if ct == "" {
		return "application/octet-stream"
	}
	if strings.HasPrefix(ct, "text/") && !strings.Contains(strings.ToLower(ct), "charset") {
		return ct + "; charset=utf-8"
	}
	return ct
}

func handleListFiles(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		folderID := r.URL.Query().Get("folderID")
		files := store.ListFiles(userID, folderID)
		items := make([]fileResponse, 0, len(files))
		for _, f := range files {
			items = append(items, toFileResponse(f))
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
	}
}

func handleUploadFile(store *Store, maxUpload int64) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		folderID := r.URL.Query().Get("folderID")
		r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
		if err := r.ParseMultipartForm(maxUpload); err != nil {
			writeError(w, http.StatusRequestEntityTooLarge, "file too large")
			return
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "file is required, use field name 'file'")
			return
		}
		defer file.Close()
		hash, size, err := store.saveBlob(file)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "cannot save blob")
			return
		}
		original := safeFilename(header.Filename)
		if original == "download" {
			original = "file-" + randomHex(8)
		}
		name := store.uniqueIfTaken(userID, folderID, original)
		contentType := header.Header.Get("Content-Type")
		if contentType == "" {
			contentType = "application/octet-stream"
		}
		now := time.Now().UTC()
		meta := FileMeta{
			ID: randomHex(16), UserID: userID, Name: name, Size: size,
			ContentType: contentType, FileType: determineFileType(contentType, name),
			StorageKey: hash, FolderID: folderID, CreatedAt: now, UpdatedAt: now,
		}
		if err := store.AddFile(meta); err != nil {
			writeError(w, http.StatusInternalServerError, "cannot save metadata")
			return
		}
		writeJSON(w, http.StatusCreated, toFileResponse(meta))
	}
}

func handleGetFile(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		f, err := store.GetFileForUser(r.PathValue("id"), userID)
		if err != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		writeJSON(w, http.StatusOK, toFileResponse(f))
	}
}

func handleDownloadFile(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		f, err := store.GetFileForUser(r.PathValue("id"), userID)
		if err != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		path, ok := store.blobFind(f.StorageKey)
		if !ok {
			writeError(w, http.StatusNotFound, "file data not found")
			return
		}
		fh, err := os.Open(path)
		if err != nil {
			writeError(w, http.StatusNotFound, "file data not found")
			return
		}
		defer fh.Close()
		w.Header().Set("Content-Type", f.ContentType)
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", safeFilename(f.Name)))
		http.ServeContent(w, r, f.Name, f.UpdatedAt, fh)
	}
}

// handlePreviewFile — отдаёт байты файла inline с корректным MIME.
// Рендер docx/xlsx/pptx делает фронтенд (preview.js), бэкенд — источник байтов.
func handlePreviewFile(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		f, err := store.GetFileForUser(r.PathValue("id"), userID)
		if err != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		path, ok := store.blobFind(f.StorageKey)
		if !ok {
			writeError(w, http.StatusNotFound, "file data not found")
			return
		}
		fh, err := os.Open(path)
		if err != nil {
			writeError(w, http.StatusNotFound, "file data not found")
			return
		}
		defer fh.Close()
		ct := previewContentType(f)
		w.Header().Set("Content-Type", ct)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if ct == "image/svg+xml" {
			// SVG может содержать скрипты — запрещаем их исполнение
			w.Header().Set("Content-Security-Policy", "sandbox")
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", safeFilename(f.Name)))
		http.ServeContent(w, r, f.Name, f.UpdatedAt, fh)
	}
}

// handlePreviewThumb — маленькое превью для списка файлов.
// Картинки пережимаются в JPEG на сервере; не-картинки — 404,
// чтобы <img> в списке никогда не тянул целый docx/pptx.
func handlePreviewThumb(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		f, err := store.GetFileForUser(r.PathValue("id"), userID)
		if err != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		ct := previewContentType(f)
		if f.FileType != "image" && !strings.HasPrefix(ct, "image/") {
			writeError(w, http.StatusNotFound, "no thumbnail for this file type")
			return
		}
		path, ok := store.blobFind(f.StorageKey)
		if !ok {
			writeError(w, http.StatusNotFound, "file data not found")
			return
		}
		if data, ok := thumbnailFor(store, f.StorageKey); ok {
			w.Header().Set("Content-Type", "image/jpeg")
			w.Header().Set("Content-Disposition", "inline")
			w.Header().Set("Cache-Control", "private, max-age=3600")
			w.Write(data)
			return
		}
		// например SVG: не декодируется в JPEG — отдаём как есть, <img> покажет
		fh, err := os.Open(path)
		if err != nil {
			writeError(w, http.StatusNotFound, "file data not found")
			return
		}
		defer fh.Close()
		w.Header().Set("Content-Type", ct)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if ct == "image/svg+xml" {
			w.Header().Set("Content-Security-Policy", "sandbox")
		}
		w.Header().Set("Content-Disposition", "inline")
		http.ServeContent(w, r, f.Name, f.UpdatedAt, fh)
	}
}

func handleRenameFile(store *Store) http.HandlerFunc {
	type req struct {
		Name string `json:"name"`
	}
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		var q req
		if err := readJSON(r, &q); err != nil {
			writeError(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		name := strings.TrimSpace(q.Name)
		if name == "" || name != safeFilename(name) {
			writeError(w, http.StatusBadRequest, "invalid name")
			return
		}
		f, err := store.RenameFile(r.PathValue("id"), userID, name)
		if err == ErrNameTaken {
			writeError(w, http.StatusConflict, "name already taken")
			return
		}
		if err != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		writeJSON(w, http.StatusOK, toFileResponse(f))
	}
}

func handleDeleteFile(store *Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		item, err := store.TrashFile(r.PathValue("id"), userID)
		if err != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "trashId": item.ID})
	}
}

func handleMoveFile(store *Store) http.HandlerFunc {
	type req struct {
		FolderID string `json:"folderID"`
	}
	return func(w http.ResponseWriter, r *http.Request) {
		userID := userIDFromContext(r.Context())
		var q req
		if err := readJSON(r, &q); err != nil {
			writeError(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		f, err := store.MoveFile(r.PathValue("id"), userID, q.FolderID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid folder")
			return
		}
		writeJSON(w, http.StatusOK, toFileResponse(f))
	}
}
