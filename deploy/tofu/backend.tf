terraform {
  backend "gcs" {
    bucket = "vk-groop-tfstate"
    prefix = "groop"
  }
}
