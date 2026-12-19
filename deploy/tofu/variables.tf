variable "project_id" {
  description = "GCP project ID."
  type        = string
  default     = "vk-groop"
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
  default     = "vk-groop-litestream"
}

variable "tfstate_bucket_name" {
  description = "GCS bucket that stores Tofu state. Created during bootstrap, not by this stack."
  type        = string
  default     = "vk-groop-tfstate"
}

variable "public_base_url" {
  description = "Public origin of the Groop deployment, used as the Google OIDC redirect host."
  type        = string
}

variable "oidc_client_id" {
  description = "Google OIDC client ID."
  type        = string
}

variable "email_allowlist" {
  description = "Comma-separated email allowlist. Production default is the deployment administrator."
  type        = string
  default     = "dr.horv@gmail.com"
}

variable "github_repository" {
  description = "GitHub repository allowed to federate into the deploy service account."
  type        = string
  default     = "Verdant-Kernel/groop"
}

variable "github_repository_id" {
  description = "Immutable GitHub repository ID used in the WIF attribute condition."
  type        = string
  default     = "1503488978"
}
