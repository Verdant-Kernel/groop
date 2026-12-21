# Single production Cloud Run deployment with GitHub WIF CD

Groop ships as one production Cloud Run service in `vk-groop` (`europe-north1`), with SQLite replicated by Litestream. After a human bootstrap, GitHub Actions deploys `main` through Workload Identity Federation, but only after CI succeeds and a maintainer approves the published Tofu plan. Apply drains the current Cloud Run instance, waits for Litestream to flush, then applies the saved plan so two revisions never write SQLite at once. A second staging environment, long-lived cloud keys, and unattended applies were rejected to keep the first live host cheap, single-writer, and reviewable. The first live host used the default Cloud Run HTTPS URL. Production can later be reached at `https://groop.verdantkernel.se` through Cloud Run domain mapping.

## Considered Options

- **Cloud Run default URL first**: Avoids Preview domain mapping and a paid load balancer while Google sign-in is proven.
- **Custom domain or staging on day one**: Clearer hostname or safer rehearsal, but extra DNS, cost, OAuth redirects, and a second SQLite replica before the product needs them.
- **GitHub deploy with a stored service-account key**: Simpler than WIF, but a long-lived credential in a public repository.

## Consequences

- Preview deploys and Steam production credentials wait for later issues.
- Custom domain mapping for `groop.verdantkernel.se` is a later human cutover. Cloud Run domain mapping stays Preview. The default `run.app` URL remains enabled for Cloud Scheduler.
- Discord production login is optional. Tofu creates `groop-discord-client-secret`. Cloud Run mounts Discord only when `enable_discord` is true, after the credentials wizard writes a secret version and applies that flag.
- IGDB production credentials are optional. Tofu creates `groop-igdb-client-secret`. Cloud Run mounts IGDB only when `enable_igdb` is true, after the IGDB wizard writes a secret version and applies that flag.
- PCGamingWiki bot credentials are optional. Tofu creates `groop-pcgw-bot-password`. Cloud Run mounts `PCGW_BOT_USER` and `PCGW_BOT_PASSWORD` only when `enable_pcgw` is true, after the PCGamingWiki wizard writes a secret version and applies that flag. Without those credentials the live adapter keeps anonymous CargoExport.
- Fork pull requests never receive GCP credentials; only `main` workflow runs can federate.
