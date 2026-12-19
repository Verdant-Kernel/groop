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

output "session_secret_id" {
  description = "Secret Manager secret ID for SESSION_SECRET."
  value       = google_secret_manager_secret.session_secret.secret_id
}
