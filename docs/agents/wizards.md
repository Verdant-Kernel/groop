# Setup wizards

A ticket that adds a human-only setup step ships a committed wizard in the same pull request.

Human-only means a person must create a secret, click through a third-party dashboard, approve a production apply, or finish another step the agent cannot do.

## What to include

1. Author `scripts/<name>-wizard.sh` with `/wizard`. Copy the library from `.claude/skills/wizard/template.sh` and leave it unchanged.
2. Add `scripts/<name>-wizard.test.sh` and run it from `make check`.
3. Link the script from `README.md`. Production mounts also belong in `deploy/README.md`.
4. Production secrets live in Secret Manager, never GitHub secrets or Tofu variables. Match the Steam and Discord wizards: create the secret container in Tofu, keep the integration off until the wizard writes a version, then mount with the serving image digest.

## When to skip

Skip a new wizard when the ticket adds no human-only setup, or when an existing wizard already captures the new values.
