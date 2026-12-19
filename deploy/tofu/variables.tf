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
