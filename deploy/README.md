# Production

One Cloud Run service `groop` in GCP project `vk-groop`, region `europe-north1`. PR screenshots and recordings go in public GCS bucket `verdantkernel-groop-pr-media` (`us-east1`), created by this Tofu stack and applied by existing CD. Tofu outputs: `pr_media_bucket` and `pr_media_base_url` (`https://storage.googleapis.com/<bucket>`). The daily Cloud Scheduler sync job runs in `europe-central2` because Scheduler has no `europe-north1` location. Local development keeps the offline `DEV_MODE=true` defaults in `.env.example`. A local live-API run uses `.env.live` and `make dev-live`. Production sets `DEV_MODE=false` in the Tofu Cloud Run template.

After the first Tofu apply, record the canonical HTTPS origin as described below. Google sign-in, `/docs`, and `/openapi` all use that origin. After the custom-domain wizard, that origin is `https://groop.verdantkernel.se`.

## Live URL

After the first apply, read the default Cloud Run HTTPS URL from Tofu:

```bash
tofu -chdir=deploy/tofu output -raw cloud_run_uri
```

`scripts/bootstrap-wizard.sh` records that value as `CLOUD_RUN_URI` in gitignored `.env.bootstrap`. Until a custom domain is live, it also records the same value as `PUBLIC_BASE_URL` and matches Google authorized origin and redirect `https://<canonical-host>/api/auth/google/callback` to it. Re-running the same Tofu output is how to find the Cloud Run URL later. Cloud Run console for service `groop` shows the same origin.

Until that apply has happened, `public_base_url` is a first-apply guess (`https://groop-<project-number>.europe-north1.run.app`). The wizard re-applies if the guess and the canonical URL differ.

Keep the default `run.app` URL enabled. Cloud Scheduler calls `/api/internal/sync` on that URL.

## Custom domain

Map `groop.verdantkernel.se` with Cloud Run domain mapping, then switch `public_base_url` to that origin:

```bash
./scripts/custom-domain-wizard.sh
```

The wizard verifies `verdantkernel.se`, maps the subdomain, walks the Loopia DNS records Cloud Run prints, waits until HTTPS serves Groop, adds Google, Discord, and Steam callbacks on the custom origin, and applies Tofu with `public_base_url=https://groop.verdantkernel.se`. Discord redirects must match exactly, with no leading or trailing spaces, and Save Changes must be clicked. Keep the existing `run.app` Google and Discord callbacks until sign-in works on the custom host. Later credential wizards read `public_base_url` from live Cloud Run, so they keep the custom origin.

## Bootstrap wizard

A human administrator runs the committed wizard. It confirms billing, enables APIs, creates state bucket `vk-groop-tfstate`, walks through the External Testing Google OAuth client, writes `groop-oidc-client-secret` to Secret Manager, builds and pushes the first image, pins Cloud Run to that image digest, applies Tofu, configures the GitHub `production` Environment approval gate, stores non-secret Workload Identity identifiers on that Environment, records the live URL, and walks the acceptance checks.

Need `gcloud`, `tofu`, Docker, `gh`, `git`, and `make`. Sign in with `gcloud auth login`, `gcloud auth application-default login`, and `gh auth login` first.

```bash
./scripts/bootstrap-wizard.sh
```

The wizard does not enable billing, create the OAuth client, or approve production deploys. The Google client secret stays in `.env.bootstrap` and Secret Manager. GitHub receives only non-secret WIF identifiers.

Cloud Run mounts Discord only when Tofu `enable_discord` is true. After Discord Tofu is on `main`, the next apply creates `groop-discord-client-secret` with Discord still off. Then add Discord credentials with:

```bash
./scripts/credentials-wizard.sh
```

The credentials wizard captures the Discord client ID and secret, registers `/api/auth/discord/callback` on the live origin, writes a `groop-discord-client-secret` version, and applies Tofu with the currently serving image so Cloud Run mounts Discord. If `groop-steam-web-api-key` already exists, the same wizard also stores a Steam Web API key. Steam mount stays with the Steam production Tofu. Re-running bootstrap keeps Discord on when Cloud Run already has `DISCORD_CLIENT_ID`.

Cloud Run mounts `STEAM_WEB_API_KEY` only when Tofu `enable_steam` is true. CD sets that flag when Secret Manager already has a latest version of `groop-steam-web-api-key`. After Steam linking lands on `main`, the first apply creates the secret container with Steam still off. Then add the key with the Steam-only wizard. Do not re-run the full bootstrap wizard.

```bash
./scripts/steam-key-wizard.sh
```

The Steam wizard captures the Steam Web API key, sets its Domain Name to the live public host, writes a `groop-steam-web-api-key` version, and applies Tofu with the currently serving image so Cloud Run mounts the key. The next CD apply also mounts the key if you only write the Secret Manager version.

Cloud Run mounts IGDB only when Tofu `enable_igdb` is true. After IGDB Tofu is on `main`, the next apply creates `groop-igdb-client-secret` with IGDB still off. Then add Twitch/IGDB credentials with:

```bash
./scripts/igdb-wizard.sh
```

The IGDB wizard captures the Twitch Client ID and Client Secret, writes a `groop-igdb-client-secret` version, and applies Tofu with the currently serving image so Cloud Run mounts IGDB. Later CD applies keep IGDB on when Cloud Run already has `IGDB_CLIENT_ID`.

Cloud Run mounts PCGamingWiki bot credentials only when Tofu `enable_pcgw` is true. After PCGamingWiki Tofu is on `main`, the next apply creates `groop-pcgw-bot-password` with PCGamingWiki still using anonymous CargoExport. Then add the bot password with:

```bash
./scripts/pcgw-wizard.sh
```

The PCGamingWiki wizard captures the bot username and password, writes a `groop-pcgw-bot-password` version, and applies Tofu with the currently serving image so Cloud Run mounts `PCGW_BOT_USER` and `PCGW_BOT_PASSWORD`. Later CD applies keep those credentials on when Cloud Run already has `PCGW_BOT_USER`. Production Cloud Run still skips the live wiki client; laptop `scripts/pcgw-sync.sh` fills PCGamingWiki records.

Cloud Run in `europe-north1` currently cannot fetch PCGamingWiki. After this deploy, fill laptop operator keys and drain the queue from a residential IP:

```bash
./scripts/pcgw-sync-setup-wizard.sh
./scripts/pcgw-sync.sh
```

The setup wizard writes gitignored `.env.live` keys `GROOP_PCGW_SYNC_TARGET`, `GROOP_PCGW_SYNC_TOKEN`, and PCGamingWiki bot username/password placeholders. It leaves `INTERNAL_SYNC_TOKEN` unchanged. The wrapper dry-runs the production queue, uploads the first Game after confirmation, asks you to **Refresh metadata** on that Game, then drains the rest after a second confirmation.

The bootstrap wizard configures Environment `production` with you as the required reviewer, `prevent_self_review` off so you can approve your own deploys, and deployments restricted to `main`. Apply and rollback jobs read those Environment variables after approval. The CD plan job runs before approval, so it cannot read Environment variables; the bootstrap wizard also stores `WORKLOAD_IDENTITY_PROVIDER` and `DEPLOY_SERVICE_ACCOUNT` as repository variables for that job.

Re-running the bootstrap wizard after Cloud Run exists keeps the currently serving image digest. It does not replace a CD digest deploy with a laptop tag.

The `$5` monthly alerts-only budget emails the project owner. It does not use Pub/Sub and does not cap spend.

## CD approval

A successful `ci` workflow run on a push to `main` starts `.github/workflows/cd.yml`. The plan job builds the image, tags it with the full git SHA and UTC `YYYYMMDD-HHMM-<shortsha>`, publishes the redacted human-readable Tofu plan on the workflow run, and stops. GitHub retains only that redacted `plan.txt`. The binary `tfplan` stores secret values, so CD writes it to `gs://vk-groop-tfstate/cd/<run-id>/tfplan` and the apply job downloads it from there.

Review that plan, then approve the `production` Environment. The job summary says **Image-only deploy** when the saved plan only updates the Cloud Run image. Plans also clear leftover Cloud Run metadata such as default `scaling` `0 -> null`, `client`, `client_version`, and a pinned `revision`; those lines are not infrastructure changes. The apply job drains Cloud Run with `--scaling=0`, waits until logs show `litestream shut down` or Monitoring shows a stable `instance_count` of 0 (flush may be unproved if only the metric path wins), routes traffic to latest, applies that same saved plan, then restores `--scaling=auto`. Apply is gated on `environment: production`. The deploy service account needs `logging.logEntries.list`, `logging.views.access`, and `monitoring.timeSeries.list` for that wait. A leftover drain is restored by the next Tofu apply, which keeps service scaling automatic.

Fork pull requests never receive GCP credentials.

## Scale-to-zero User-survival check

Production Cloud Run uses request-based billing, `cpu_idle = true`, and `min_instance_count = 0`. Litestream restores SQLite from bucket `vk-groop-litestream` on cold start, syncs every second while the instance has CPU, and flushes on shutdown (`deploy/litestream.yml`, `sync-interval: 1s`, `shutdown-sync-timeout: 8s`). Overlapping Cloud Run revisions are not safe for this SQLite replica: deploys, rollbacks, allowlist updates, and Tofu-applying wizards drain the current instance first.

Email matching lowercases addresses. Gmail and Googlemail also ignore dots and `+tags`, so `Dr.Horv@gmail.com` and `drhorv+invite@googlemail.com` are the same allowlisted **User**. Other domains keep dots.

Update the production allowlist from a laptop, not from git:

```bash
# .env.allowed-emails is gitignored. One address per line. # comments allowed.
./scripts/update-allowed-emails.sh
```

The script reads Cloud Run, prints added and removed addresses, drains the current instance, and applies Tofu with the currently serving image digest. Later CD plans keep the live `EMAIL_ALLOWLIST`. If a saved CD plan still has the previous list, the apply job stops and asks for a new CD run. An empty list is rejected so production sign-in does not open.

After an allowlisted **User** (`dr.horv@gmail.com` on the first deploy) has signed in over HTTPS:

1. Wait until Cloud Run has scaled to zero, or deploy a new revision.
2. Open the live URL and sign in again as the same allowlisted account.
3. Confirm that same **User** still exists.

The bootstrap wizard records this as `ACCEPT_USER_SURVIVES_SCALE_TO_ZERO` in `.env.bootstrap`. If the **User** is missing after the cold start, see ADR `docs/adr/0005-request-based-billing-with-litestream-shutdown-flush.md`.

## Rollback

Rollback is a manual `workflow_dispatch` of `.github/workflows/rollback.yml` from `main`. It waits for the same `production` Environment approval, drains the current Cloud Run instance, then redeploys the chosen previous image digest. Database migrations stay forward-only.

Copy a previous digest from a CD run summary, or list Artifact Registry images:

```bash
gcloud artifacts docker images list \
  europe-north1-docker.pkg.dev/vk-groop/groop/groop \
  --include-tags
```

Then run the workflow from GitHub Actions, or:

```bash
gh workflow run rollback.yml --ref main -f digest='sha256:<64 hex chars>'
```

The digest input accepts `sha256:...` or `image@sha256:...`. After approval, production serves that digest.
