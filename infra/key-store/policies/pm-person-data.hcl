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
# Signing keys live in their own mount and are created on first use, Ed25519 only. "+" matches one
# path segment, so no sub-path (rotate, config, trim, export) is granted: those are the operator's.
path "transit-signing/keys/+" {
  # No "read": the store answers a write with the key, and a required parameter applies to reads.
  capabilities = ["create", "update"]
  # Without a type the store would make an encryption key.
  required_parameters = ["type"]
  allowed_parameters = {
    "type" = ["ed25519"]
  }
}
path "transit-signing/sign/+" {
  capabilities = ["update"]
}
