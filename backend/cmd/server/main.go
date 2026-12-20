// Command server runs the Groop HTTP API and can print the OpenAPI spec.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/danielgtaylor/huma/v2/humacli"
	"github.com/spf13/cobra"

	"github.com/Verdant-Kernel/groop/backend/internal/adapters/dev"
	"github.com/Verdant-Kernel/groop/backend/internal/adapters/live"
	"github.com/Verdant-Kernel/groop/backend/internal/api"
	"github.com/Verdant-Kernel/groop/backend/internal/config"
	"github.com/Verdant-Kernel/groop/backend/internal/db"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// Options are CLI flags bound by humacli.
type Options struct {
	Port int `doc:"Port to listen on" short:"p" default:"0"`
}

func main() {
	cli := humacli.New(func(hooks humacli.Hooks, opts *Options) {
		hooks.OnStart(func() {
			if err := config.ApplyDotEnv(); err != nil {
				log.Fatal(err)
			}
			cfg := mustConfig(opts)
			login, dataProvider, apiOpts := providers(cfg)

			ctx := context.Background()
			sqlDB, err := db.Open(ctx, cfg.DBPath)
			if err != nil {
				log.Fatal(err)
			}
			defer func() { _ = sqlDB.Close() }()

			handler, _ := api.New(cfg, sqlDB, login, dataProvider, apiOpts...)
			srv := &http.Server{
				Addr:              api.ListenAddr(cfg.Port),
				Handler:           handler,
				ReadHeaderTimeout: 5 * time.Second,
			}
			log.Printf("listening on %s (DEV_MODE=%v)", srv.Addr, cfg.DevMode)
			if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				log.Fatal(err)
			}
		})
	})

	cli.Root().AddCommand(&cobra.Command{
		Use:   "openapi",
		Short: "Print the OpenAPI 3.1 JSON spec without starting the listener",
		Run: func(_ *cobra.Command, _ []string) {
			cfg := mustConfig(&Options{})
			login, dataProvider, apiOpts := providers(cfg)
			_, apiInst := api.New(cfg, nil, login, dataProvider, apiOpts...)
			spec, err := api.OpenAPIJSON(apiInst)
			if err != nil {
				log.Fatal(err)
			}
			if _, err := os.Stdout.Write(spec); err != nil {
				log.Fatal(err)
			}
		},
	})

	cli.Root().Aliases = append(cli.Root().Aliases, "serve")
	cli.Run()
}

func mustConfig(opts *Options) config.Config {
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}
	if opts != nil && opts.Port > 0 {
		cfg.Port = opts.Port
	}
	return cfg
}

func providers(cfg config.Config) (map[string]ports.AuthProvider, ports.ExternalDataProvider, []api.Option) {
	if cfg.DevMode {
		return map[string]ports.AuthProvider{
			"google":  dev.NewOAuthProvider("google"),
			"discord": dev.NewOAuthProvider("discord"),
		}, dev.DataProvider{}, []api.Option{api.WithSteam(dev.SteamProvider{})}
	}
	login := map[string]ports.AuthProvider{}
	if cfg.OIDCClientID != "" {
		login["google"] = live.NewGoogleAuth(cfg.OIDCClientID, cfg.OIDCClientSecret, cfg.OIDCRedirectURL)
	}
	if cfg.DiscordClientID != "" {
		login["discord"] = live.NewDiscordAuth(cfg.DiscordClientID, cfg.DiscordClientSecret, cfg.DiscordRedirectURL)
	}
	var opts []api.Option
	if cfg.SteamWebAPIKey != "" && cfg.SteamReturnURL != "" {
		opts = append(opts, api.WithSteam(live.NewSteamProvider(cfg.SteamWebAPIKey, cfg.SteamReturnURL)))
	}
	return login, live.NewDataProvider(cfg.ExternalDataBaseURL, cfg.ExternalDataAPIKey), opts
}
