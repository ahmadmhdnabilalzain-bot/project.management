# The key store of one client installation (ADR-0012 Amendment 1). One node, integrated storage,
# TLS only. Sealed after every restart until three key holders unseal it (see README.md).
ui = false

storage "raft" {
  path    = "/openbao/file"
  node_id = "key-store-1"
}

listener "tcp" {
  address       = "0.0.0.0:8200"
  tls_cert_file = "/openbao/tls/tls.crt"
  tls_key_file  = "/openbao/tls/tls.key"
}

api_addr     = "https://key-store:8200"
cluster_addr = "https://key-store:8201"

# Every request is logged to the container's output; values in it are hashed by the store.
audit "file" "stdout" {
  options = {
    file_path = "stdout"
  }
}
