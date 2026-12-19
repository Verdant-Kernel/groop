// Package migrations holds Goose SQL files embedded into the server binary.
package migrations

import "embed"

// FS is the embedded Goose migration filesystem.
//
//go:embed *.sql
var FS embed.FS
