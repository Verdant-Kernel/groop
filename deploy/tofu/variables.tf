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

variable "scheduler_region" {
  description = "Cloud Scheduler region. Scheduler has no europe-north1 location; europe-central2 is Google's fallback for Finland."
  type        = string
  default     = "europe-central2"
}

variable "service_name" {
  description = "Cloud Run service name."
  type        = string
  default     = "groop"
}

variable "image" {
  description = "Container image URI deployed to Cloud Run. Must be pinned to a digest."
  type        = string

  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.image))
    error_message = "image must be pinned to a digest (repository@sha256:<64 hex chars>)."
  }
}

variable "litestream_bucket_name" {
  description = "GCS bucket used for Litestream replication."
  type        = string
  default     = "vk-groop-litestream"
}

variable "pr_media_bucket_name" {
  description = "Public GCS bucket for PR screenshots and recordings in us-east1."
  type        = string
  default     = "verdantkernel-groop-pr-media"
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

variable "enable_discord" {
  description = "Mount Discord OAuth2 on Cloud Run. Enable only after Secret Manager has a Discord client-secret version."
  type        = bool
  default     = false
}

variable "discord_client_id" {
  description = "Discord OAuth2 client ID. Required when enable_discord is true."
  type        = string
  default     = ""

  validation {
    condition     = !var.enable_discord || length(trimspace(var.discord_client_id)) > 0
    error_message = "discord_client_id is required when enable_discord is true."
  }
}

variable "enable_steam" {
  description = "Mount STEAM_WEB_API_KEY on Cloud Run. Enable only after Secret Manager has a Steam Web API key version."
  type        = bool
  default     = false
}

variable "enable_igdb" {
  description = "Mount IGDB Twitch credentials on Cloud Run. Enable only after Secret Manager has an IGDB client-secret version."
  type        = bool
  default     = false
}

variable "igdb_client_id" {
  description = "Twitch/IGDB client ID. Required when enable_igdb is true."
  type        = string
  default     = ""

  validation {
    condition     = !var.enable_igdb || length(trimspace(var.igdb_client_id)) > 0
    error_message = "igdb_client_id is required when enable_igdb is true."
  }
}

variable "enable_pcgw" {
  description = "Mount PCGamingWiki bot credentials on Cloud Run. Enable only after Secret Manager has a PCGW bot-password version."
  type        = bool
  default     = false
}

variable "pcgw_bot_user" {
  description = "PCGamingWiki bot username, such as User@Groop. Required when enable_pcgw is true."
  type        = string
  default     = ""

  validation {
    condition     = !var.enable_pcgw || length(trimspace(var.pcgw_bot_user)) > 0
    error_message = "pcgw_bot_user is required when enable_pcgw is true."
  }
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
  description = "Immutable GitHub repository ID used in the WIF subject."
  type        = string
  default     = "1503488978"
}

variable "github_owner_id" {
  description = "Immutable GitHub owner ID used in the WIF subject."
  type        = string
  default     = "371164811"
}
