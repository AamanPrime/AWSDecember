package main

import (
	"net/http"
	"os"
	"path"
	"strings"
)

func publicHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		if r.Method == http.MethodPost {
			if origin := r.Header.Get("Origin"); origin != "" && origin != "https://"+r.URL.Host {
				fail(w, http.StatusForbidden, "Use the demo's own origin.")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// The release copies only web/dist into the Lambda package. Avoid directory
// listings, bootstraps and arbitrary files from the Lambda working directory.
func webAsset(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	switch name {
	case "index.html", "sw.js", "manifest.webmanifest":
		w.Header().Set("Cache-Control", "no-cache")
	case "directory.json", "mark.svg", "delhi.webp", "delhi-city.webp", "icon-192.png", "icon-512.png":
		w.Header().Set("Cache-Control", "public, max-age=3600")
	default:
		if path.Dir(name) != "assets" || path.Clean(name) != name || strings.HasPrefix(path.Base(name), ".") {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	file, err := os.Open("web/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	// Minimal AL2023 images may have no system MIME database.
	switch path.Ext(name) {
	case ".webmanifest":
		w.Header().Set("Content-Type", "application/manifest+json")
	case ".png":
		w.Header().Set("Content-Type", "image/png")
	case ".webp":
		w.Header().Set("Content-Type", "image/webp")
	case ".woff2":
		w.Header().Set("Content-Type", "font/woff2")
	case ".svg":
		w.Header().Set("Content-Type", "image/svg+xml")
	case ".js":
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	case ".css":
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
	case ".json":
		w.Header().Set("Content-Type", "application/json")
	case ".txt":
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	}
	http.ServeContent(w, r, name, info.ModTime(), file)
}
