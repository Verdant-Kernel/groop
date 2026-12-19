# Request-based Cloud Run billing with Litestream shutdown flush

Production Cloud Run stays on request-based billing and scales to zero. Litestream’s durability guarantee across that scale-to-zero is the shutdown flush, with `shutdown-sync-timeout` kept inside Cloud Run’s 10-second `SIGTERM` window. Instance-based billing would give Litestream CPU between requests, but idle time after each wake is billed and a frequent Scheduler job can keep the instance warm.

## Considered Options

- **Instance-based billing / CPU always allocated**: Safer background replication, rejected for the first deploy because sporadic friend-group traffic should stay near the free tier.
- **Rely on a long Litestream sync interval**: A 15-minute idle window usually ends before a slow interval fires, so the interval is only a backup while the instance is alive.

## Consequences

- If the scale-to-zero sign-in test loses the **User**, switch to instance-based billing rather than keeping a permanent minimum instance.
- Until real sync work exists, Cloud Scheduler calls the internal sync endpoint daily so a no-op job does not pin the instance.