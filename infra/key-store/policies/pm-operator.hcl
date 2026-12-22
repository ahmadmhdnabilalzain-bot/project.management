# The operator login (a password the client's IT keeps). It can only run a root token generation,
# which still needs three unseal shares. It reaches no key and no data.
path "sys/generate-root-token/*" {
  capabilities = ["create", "read", "update", "delete", "sudo"]
}
