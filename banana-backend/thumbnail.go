package main

import (
	"bytes"
	"image"
	"image/jpeg"
	"os"
	"sync"

	// декодеры популярных форматов для превью
	_ "image/gif"
	_ "image/png"
)

const thumbMaxDim = 320 // пикселей по большей стороне

var (
	thumbMu    sync.Mutex
	thumbCache = map[string][]byte{}
)

// makeThumbnail читает картинку с диска и возвращает маленький JPEG-превью.
func makeThumbnail(path string) ([]byte, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, "", err
	}
	defer f.Close()

	img, _, err := image.Decode(f)
	if err != nil {
		return nil, "", err
	}

	m := resizeNearest(img, thumbMaxDim)

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, m, &jpeg.Options{Quality: 80}); err != nil {
		return nil, "", err
	}
	return buf.Bytes(), "image/jpeg", nil
}

// resizeNearest — уменьшение картинки без внешних зависимостей.
// Для превью в списке файлов качества nearest-neighbour более чем достаточно.
func resizeNearest(src image.Image, maxDim int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return src
	}
	nw, nh := w, h
	if w > maxDim || h > maxDim {
		scale := float64(w) / float64(h)
		if scale >= 1 {
			nw = maxDim
			nh = int(float64(maxDim) / scale)
		} else {
			nh = maxDim
			nw = int(float64(maxDim) * scale)
		}
		if nw < 1 {
			nw = 1
		}
		if nh < 1 {
			nh = 1
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	for y := 0; y < nh; y++ {
		sy := b.Min.Y + y*h/nh
		for x := 0; x < nw; x++ {
			sx := b.Min.X + x*w/nw
			dst.Set(x, y, src.At(sx, sy))
		}
	}
	return dst
}

// thumbnailFor — отдаёт превью blob'а: сначала из кэша памяти,
// затем с диска (blobs/<hash>.thumb.jpg), иначе генерирует на лету
// и кладёт в кэш и на диск.
func thumbnailFor(store *Store, storageKey string) ([]byte, bool) {
	thumbMu.Lock()
	if t, ok := thumbCache[storageKey]; ok {
		thumbMu.Unlock()
		return t, true
	}
	thumbMu.Unlock()

	path, ok := store.blobFind(storageKey)
	if !ok {
		return nil, false
	}
	thumbPath := path + ".thumb.jpg"
	if data, err := os.ReadFile(thumbPath); err == nil && len(data) > 0 {
		thumbMu.Lock()
		thumbCache[storageKey] = data
		thumbMu.Unlock()
		return data, true
	}
	data, _, err := makeThumbnail(path)
	if err != nil {
		return nil, false
	}
	go func() { _ = os.WriteFile(thumbPath, data, 0644) }()
	thumbMu.Lock()
	thumbCache[storageKey] = data
	thumbMu.Unlock()
	return data, true
}

// GenerateMissingThumbs — фоновая генерация превью для всех картинок в облаке
// сразу после старта, чтобы список файлов грузился мгновенно.
func GenerateMissingThumbs(s *Store) int {
	s.mu.Lock()
	keys := map[string]bool{}
	for _, f := range s.db.Files {
		if f.FileType == "image" {
			keys[f.StorageKey] = true
		}
	}
	s.mu.Unlock()

	done := 0
	for k := range keys {
		if _, ok := thumbnailFor(s, k); ok {
			done++
		}
	}
	return done
}
