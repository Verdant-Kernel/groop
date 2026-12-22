# Request-based Cloud Run billing with Litestream shutdown flush

Production Cloud Run stays on request-based billing (`cpu_idle = true`) and scales to zero. Litestream syncs every second while the instance has CPU, and the durability guarantee across scale-to-zero is the shutdown flush. The Go server handles `SIGTERM` by shutting down HTTP and closing SQLite before Litestream’s final sync, with `shutdown-sync-timeout` kept inside Cloud Run’s 10-second `SIGTERM` window. Instance-based billing would give Litestream CPU between requests, but idle time after each wake is billed and a frequent Scheduler job can keep the instance warm.

Cloud Run starts a new revision before it stops the old one, and revision `max_instance_count = 1` does not serialize that overlap. Production deploys therefore drain the current instance with `--scaling=0`, wait until Litestream has shut down (enough on its own; Monitoring samples can lag), or until Monitoring shows a stable idle (`instance_count` 0 or an empty series for consecutive polls)—including after a writer was observed, so a failed Litestream flush cannot block deploys once the instance is gone—then apply the new revision and restore `--scaling=auto`. Succeeding without a shut-down log means the last flush was not proved. Tofu desired state stays automatic scaling so a leftover drain cannot leave production disabled.

## Considered Options

- **Instance-based billing / CPU always allocated**: Safer background replication, rejected for the first deploy because sporadic friend-group traffic should stay near the free tier.
- **Rely on a long Litestream sync interval**: A 15-minute idle window usually ends before a slow interval fires, so the interval is only a backup while the instance is alive.
- **Overlapping Cloud Run revisions**: Rejected after deploys restored a stale SQLite replica while the previous writer was still alive.

## Consequences

- If the scale-to-zero sign-in test loses the **User**, switch to instance-based billing rather than keeping a permanent minimum instance.
- Until real sync work exists, Cloud Scheduler calls the internal sync endpoint daily so a no-op job does not pin the instance.
- Production applies, rollbacks, allowlist updates, and Tofu-applying wizards share one drain helper. A wait timeout fails the deploy and restores automatic scaling.
