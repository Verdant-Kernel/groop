//go:build !embed_frontend

package web

import "github.com/go-chi/chi/v5"

func mount(_ chi.Router) {}
