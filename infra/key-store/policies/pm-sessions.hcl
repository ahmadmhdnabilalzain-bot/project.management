# The API's token for browser sessions: use of the session master key, nothing else.
# "update" only: a key that is missing is never created by using it.
path "transit/encrypt/pm-session-kek" {
  capabilities = ["update"]
}
path "transit/decrypt/pm-session-kek" {
  capabilities = ["update"]
}
# Readiness reads the key's metadata (never key material).
path "transit/keys/pm-session-kek" {
  capabilities = ["read"]
}
