terraform {
  required_version = ">= 1.6.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "google" {
  project               = var.project_id
  region                = var.region
  billing_project       = var.project_id
  user_project_override = true
}

data "google_project" "current" {
  project_id = var.project_id
}

resource "google_project_service" "services" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudbilling.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "cloudscheduler.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "monitoring.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])
  service            = each.value
  disable_on_destroy = false
}

resource "google_storage_bucket" "litestream" {
  name                        = var.litestream_bucket_name
  location                    = var.region
  uniform_bucket_level_access = true
  force_destroy               = false
  public_access_prevention    = "enforced"

  versioning {
    enabled = true
  }

  depends_on = [google_project_service.services]
}

resource "google_storage_bucket" "pr_media" {
  name                        = var.pr_media_bucket_name
  location                    = "us-east1"
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  force_destroy               = false
  public_access_prevention    = "inherited"

  lifecycle_rule {
    condition {
      age = 180
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.services]
}

resource "google_storage_bucket_iam_member" "pr_media_public_read" {
  bucket = google_storage_bucket.pr_media.name
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}

resource "google_artifact_registry_repository" "images" {
  location      = var.region
  repository_id = var.service_name
  format        = "DOCKER"
  depends_on    = [google_project_service.services]
}

resource "google_secret_manager_secret" "session_secret" {
  secret_id = "${var.service_name}-session-secret"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "google_secret_manager_secret" "oidc_client_secret" {
  secret_id = "${var.service_name}-oidc-client-secret"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "google_secret_manager_secret_iam_member" "run_oidc_client_secret" {
  secret_id = google_secret_manager_secret.oidc_client_secret.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret" "discord_client_secret" {
  secret_id = "${var.service_name}-discord-client-secret"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "google_secret_manager_secret_iam_member" "run_discord_client_secret" {
  secret_id = google_secret_manager_secret.discord_client_secret.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret" "steam_web_api_key" {
  secret_id = "${var.service_name}-steam-web-api-key"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "google_secret_manager_secret_iam_member" "run_steam_web_api_key" {
  secret_id = google_secret_manager_secret.steam_web_api_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret" "igdb_client_secret" {
  secret_id = "${var.service_name}-igdb-client-secret"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "google_secret_manager_secret_iam_member" "run_igdb_client_secret" {
  secret_id = google_secret_manager_secret.igdb_client_secret.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret" "pcgw_bot_password" {
  secret_id = "${var.service_name}-pcgw-bot-password"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "google_secret_manager_secret_iam_member" "run_pcgw_bot_password" {
  secret_id = google_secret_manager_secret.pcgw_bot_password.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret" "internal_sync_token" {
  secret_id = "${var.service_name}-internal-sync-token"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.services]
}

resource "random_password" "session_secret" {
  length  = 48
  special = false
}

resource "random_password" "internal_sync_token" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret_version" "session_secret" {
  secret      = google_secret_manager_secret.session_secret.id
  secret_data = random_password.session_secret.result
}

resource "google_secret_manager_secret_version" "internal_sync_token" {
  secret      = google_secret_manager_secret.internal_sync_token.id
  secret_data = random_password.internal_sync_token.result
}

resource "google_service_account" "run" {
  account_id   = "${var.service_name}-run"
  display_name = "Groop Cloud Run runtime"
}

resource "google_storage_bucket_iam_member" "run_litestream" {
  bucket = google_storage_bucket.litestream.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret_iam_member" "run_session_secret" {
  secret_id = google_secret_manager_secret.session_secret.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_secret_manager_secret_iam_member" "run_sync_token" {
  secret_id = google_secret_manager_secret.internal_sync_token.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_cloud_run_v2_service" "app" {
  name                = var.service_name
  location            = var.region
  deletion_protection = true
  ingress             = "INGRESS_TRAFFIC_ALL"

  scaling {
    min_instance_count = 0
    scaling_mode       = "AUTOMATIC"
  }

  template {
    service_account = google_service_account.run.email
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    containers {
      image = var.image

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle = true
      }

      env {
        name  = "DEV_MODE"
        value = "false"
      }
      env {
        name  = "DB_PATH"
        value = "/tmp/groop.db"
      }
      env {
        name  = "LITESTREAM_GCS_BUCKET"
        value = google_storage_bucket.litestream.name
      }
      env {
        name = "SESSION_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.session_secret.secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "INTERNAL_SYNC_TOKEN"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.internal_sync_token.secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "OIDC_CLIENT_ID"
        value = var.oidc_client_id
      }
      env {
        name = "OIDC_CLIENT_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.oidc_client_secret.secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "OIDC_REDIRECT_URL"
        value = "${trimsuffix(var.public_base_url, "/")}/api/auth/google/callback"
      }
      dynamic "env" {
        for_each = var.enable_discord ? [var.discord_client_id] : []
        content {
          name  = "DISCORD_CLIENT_ID"
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.enable_discord ? [google_secret_manager_secret.discord_client_secret.secret_id] : []
        content {
          name = "DISCORD_CLIENT_SECRET"
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }
      dynamic "env" {
        for_each = var.enable_discord ? ["${trimsuffix(var.public_base_url, "/")}/api/auth/discord/callback"] : []
        content {
          name  = "DISCORD_REDIRECT_URL"
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.enable_steam ? [google_secret_manager_secret.steam_web_api_key.secret_id] : []
        content {
          name = "STEAM_WEB_API_KEY"
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }
      env {
        name  = "STEAM_RETURN_URL"
        value = "${trimsuffix(var.public_base_url, "/")}/api/platform/steam/callback"
      }
      dynamic "env" {
        for_each = var.enable_igdb ? [var.igdb_client_id] : []
        content {
          name  = "IGDB_CLIENT_ID"
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.enable_igdb ? [google_secret_manager_secret.igdb_client_secret.secret_id] : []
        content {
          name = "IGDB_CLIENT_SECRET"
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }
      dynamic "env" {
        for_each = var.enable_pcgw ? [var.pcgw_bot_user] : []
        content {
          name  = "PCGW_BOT_USER"
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.enable_pcgw ? [google_secret_manager_secret.pcgw_bot_password.secret_id] : []
        content {
          name = "PCGW_BOT_PASSWORD"
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }
      env {
        name  = "EMAIL_ALLOWLIST"
        value = var.email_allowlist
      }

      ports {
        container_port = 8080
      }
    }
  }

  depends_on = [
    google_project_service.services,
    google_secret_manager_secret_iam_member.run_session_secret,
    google_secret_manager_secret_iam_member.run_sync_token,
    google_secret_manager_secret_iam_member.run_oidc_client_secret,
    google_secret_manager_secret_iam_member.run_discord_client_secret,
    google_secret_manager_secret_iam_member.run_steam_web_api_key,
    google_secret_manager_secret_iam_member.run_igdb_client_secret,
    google_secret_manager_secret_iam_member.run_pcgw_bot_password,
    google_secret_manager_secret_version.session_secret,
    google_secret_manager_secret_version.internal_sync_token,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  name     = google_cloud_run_v2_service.app.name
  location = google_cloud_run_v2_service.app.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_scheduler_job" "sync" {
  name             = "${var.service_name}-sync"
  region           = var.scheduler_region
  schedule         = "0 0 * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "320s"

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.app.uri}/api/internal/sync"
    headers = {
      "Content-Type"     = "application/json"
      "X-Internal-Token" = random_password.internal_sync_token.result
    }
    # Google provider 6.50.0 writes the API-injected Authorization header into
    # state when oidc_token is set, so every later plan wants to edit this job.
    # Daily sync authenticates with X-Internal-Token; Cloud Run allows unauthenticated invoke.
  }

  depends_on = [google_project_service.services]
}

resource "google_billing_budget" "monthly" {
  billing_account = data.google_project.current.billing_account
  display_name    = "${var.service_name}-monthly"

  budget_filter {
    projects        = ["projects/${data.google_project.current.number}"]
    calendar_period = "MONTH"
  }

  amount {
    specified_amount {
      units = "5"
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }
  threshold_rules {
    threshold_percent = 0.9
  }
  threshold_rules {
    threshold_percent = 1.0
  }

  all_updates_rule {
    # Provider 6.x requires this or pubsub_topic. An empty list keeps alerts
    # email-only: project owners, with no Pub/Sub and no spend cap.
    monitoring_notification_channels = []
    enable_project_level_recipients  = true
  }

  depends_on = [google_project_service.services]
}
