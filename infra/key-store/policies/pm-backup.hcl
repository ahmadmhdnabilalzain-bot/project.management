# The token of the backup job: take a snapshot of the store's (encrypted) storage, nothing else.
path "sys/storage/raft/snapshot" {
  capabilities = ["read"]
}
