// Package web serves the SPA in production builds and is a no-op in local API-only mode.
package web

import "github.com/go-chi/chi/v5"

// Mount attaches static asset routes when the frontend is embedded.
func Mount(r chi.Router) {
	mount(r)
}
