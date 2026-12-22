//go:build embed_frontend

package web

import (
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
)

func init() {
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

//go:embed all:dist
var distFS embed.FS

func mount(r chi.Router) {
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		panic(err)
	}
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		panic(err)
	}
	fileServer := http.StripPrefix("/", http.FileServer(http.FS(sub)))

	r.Get("/*", func(w http.ResponseWriter, req *http.Request) {
		path := req.URL.Path
		if isReserved(path) {
			http.NotFound(w, req)
			return
		}
		if path != "/" {
			name := strings.TrimPrefix(path, "/")
			f, openErr := sub.Open(name)
			if openErr == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, req)
				return
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(index)
	})
}

func isReserved(path string) bool {
	return strings.HasPrefix(path, "/api") ||
		strings.HasPrefix(path, "/docs") ||
		strings.HasPrefix(path, "/openapi") ||
		strings.HasPrefix(path, "/schemas")
}
