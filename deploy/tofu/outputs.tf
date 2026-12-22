output "cloud_run_uri" {
  description = "Public URI of the Cloud Run service."
  value       = google_cloud_run_v2_service.app.uri
}

output "artifact_registry_repo" {
  description = "Artifact Registry repository ID."
  value       = google_artifact_registry_repository.images.id
}

output "litestream_bucket" {
  description = "GCS bucket used for SQLite replication."
  value       = google_storage_bucket.litestream.name
}

output "pr_media_bucket" {
  description = "Public GCS bucket for PR screenshots and recordings."
  value       = google_storage_bucket.pr_media.name
}

output "pr_media_base_url" {
  description = "Public HTTPS base URL for objects in the PR media bucket."
  value       = "https://storage.googleapis.com/${google_storage_bucket.pr_media.name}"
}

output "session_secret_id" {
  description = "Secret Manager secret ID for SESSION_SECRET."
  value       = google_secret_manager_secret.session_secret.secret_id
}

output "oidc_client_secret_id" {
  description = "Secret Manager secret ID for the Google OIDC client secret. Bootstrap writes the version."
  value       = google_secret_manager_secret.oidc_client_secret.secret_id
}

output "discord_client_secret_id" {
  description = "Secret Manager secret ID for the Discord OAuth2 client secret. The credentials wizard writes the version."
  value       = google_secret_manager_secret.discord_client_secret.secret_id
}

output "steam_web_api_key_id" {
  description = "Secret Manager secret ID for the Steam Web API key. The Steam wizard writes the version."
  value       = google_secret_manager_secret.steam_web_api_key.secret_id
}

output "igdb_client_secret_id" {
  description = "Secret Manager secret ID for the IGDB Twitch client secret. The IGDB wizard writes the version."
  value       = google_secret_manager_secret.igdb_client_secret.secret_id
}

output "project_id" {
  description = "GCP project ID."
  value       = var.project_id
}

output "project_number" {
  description = "GCP project number."
  value       = data.google_project.current.number
}

output "workload_identity_provider" {
  description = "Full Workload Identity provider resource name for GitHub Actions auth."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "workload_identity_pool" {
  description = "Workload Identity pool resource name."
  value       = google_iam_workload_identity_pool.github.name
}

output "deploy_service_account" {
  description = "Service account GitHub CD impersonates through Workload Identity Federation."
  value       = google_service_account.deploy.email
}
