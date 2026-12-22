# The API's token for person data and signatures. No access to the session master key.
path "transit/encrypt/pm-person-data-kek" {
  capabilities = ["update"]
}
path "transit/decrypt/pm-person-data-kek" {
  capabilities = ["update"]
}
path "transit/rewrap/pm-person-data-kek" {
  capabilities = ["update"]
}
path "transit/keys/pm-person-data-kek" {
  capabilities = ["read"]
}
# Signing keys are created on first use, Ed25519 only. No export, backup or delete path is granted.
path "transit/keys/pm-sign-*" {
  capabilities = ["create", "read", "update"]
  allowed_parameters = {
    "type" = ["ed25519"]
  }
}
path "transit/sign/pm-sign-*" {
  capabilities = ["update"]
}
