// Command server runs the Groop HTTP API and can print the OpenAPI spec.
package main

import (
	"context"
	"database/sql"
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
	"github.com/Verdant-Kernel/groop/backend/internal/pcgwsync"
	"github.com/Verdant-Kernel/groop/backend/internal/ports"
)

// Options are CLI flags bound by humacli.
type Options struct {
	Port int `doc:"Port to listen on" short:"p" default:"0"`
}

func main() {
	cli := humacli.New(func(hooks humacli.Hooks, opts *Options) {
		var sqlDB *sql.DB
		var srv *http.Server
		hooks.OnStart(func() {
			if err := config.ApplyDotEnv(); err != nil {
				log.Fatal(err)
			}
			cfg := mustConfig(opts)
			login, apiOpts := providers(cfg)

			ctx := context.Background()
			opened, err := db.Open(ctx, cfg.DBPath)
			if err != nil {
				log.Fatal(err)
			}
			sqlDB = opened

			handler, _ := api.New(cfg, sqlDB, login, apiOpts...)
			srv = &http.Server{
				Addr:              api.ListenAddr(cfg.Port),
				Handler:           handler,
				ReadHeaderTimeout: 5 * time.Second,
			}
			log.Printf("listening on %s (DEV_MODE=%v)", srv.Addr, cfg.DevMode)
			if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				log.Fatal(err)
			}
		})
		hooks.OnStop(func() {
			if srv != nil {
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
				defer cancel()
				if err := srv.Shutdown(ctx); err != nil {
					log.Printf("http shutdown: %v", err)
				}
			}
			if sqlDB != nil {
				if err := sqlDB.Close(); err != nil {
					log.Printf("sqlite close: %v", err)
				} else {
					log.Print("sqlite closed")
				}
			}
		})
	})

	cli.Root().AddCommand(&cobra.Command{
		Use:   "openapi",
		Short: "Print the OpenAPI 3.1 JSON spec without starting the listener",
		Run: func(_ *cobra.Command, _ []string) {
			cfg := mustConfig(&Options{})
			login, apiOpts := providers(cfg)
			_, apiInst := api.New(cfg, nil, login, apiOpts...)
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
	cli.Root().AddCommand(pcgwSyncCommand())
	cli.Run()
}

func pcgwSyncCommand() *cobra.Command {
	var target string
	var gameID int64
	var limit int
	var dryRun bool
	cmd := &cobra.Command{
		Use:   "pcgw-sync",
		Short: "Fetch PCGamingWiki on this laptop and upload terminal records",
		Run: func(cmd *cobra.Command, _ []string) {
			if err := config.ApplyDotEnv(); err != nil {
				log.Fatal(err)
			}
			err := pcgwsync.Run(cmd.Context(), pcgwsync.Options{
				Target:      target,
				Token:       pcgwsync.TokenFromEnv(os.Getenv("GROOP_PCGW_SYNC_TOKEN"), os.Getenv("INTERNAL_SYNC_TOKEN")),
				GameID:      gameID,
				Limit:       limit,
				DryRun:      dryRun,
				BotUser:     os.Getenv("PCGW_BOT_USER"),
				BotPassword: os.Getenv("PCGW_BOT_PASSWORD"),
				Out:         os.Stdout,
			})
			if err != nil {
				log.Fatal(err)
			}
		},
	}
	cmd.Flags().StringVar(&target, "target", "http://127.0.0.1:8080", "Groop server origin")
	cmd.Flags().Int64Var(&gameID, "game-id", 0, "Re-fetch one Game even if it already has a terminal PCGamingWiki marker")
	cmd.Flags().IntVar(&limit, "limit", 0, "Maximum Games to drain")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "List the queue and write nothing")
	return cmd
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

func providers(cfg config.Config) (map[string]ports.AuthProvider, []api.Option) {
	if cfg.DevMode {
		return map[string]ports.AuthProvider{
			"google":  dev.NewOAuthProvider("google"),
			"discord": dev.NewOAuthProvider("discord"),
		}, []api.Option{api.WithSteam(dev.SteamProvider{})}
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
	return login, opts
}
