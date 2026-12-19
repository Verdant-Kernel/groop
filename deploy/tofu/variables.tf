variable "project_id" {
  description = "GCP project ID."
  type        = string
}

variable "region" {
  description = "GCP region. europe-north1 is Cloud Run Always Free eligible."
  type        = string
  default     = "europe-north1"
}

variable "service_name" {
  description = "Cloud Run service name."
  type        = string
  default     = "groop"
}

variable "image" {
  description = "Container image URI deployed to Cloud Run."
  type        = string
}

variable "litestream_bucket_name" {
  description = "GCS bucket used for Litestream replication."
  type        = string
}

variable "public_base_url" {
  description = "Public origin of the Groop deployment, used as the Google OIDC redirect host."
  type        = string
}

variable "oidc_client_id" {
  description = "Google OIDC client ID."
  type        = string
}

variable "oidc_client_secret" {
  description = "Google OIDC client secret."
  type        = string
  sensitive   = true
}

variable "email_allowlist" {
  description = "Optional comma-separated email allowlist. Empty leaves sign-in open."
  type        = string
  default     = ""
}
