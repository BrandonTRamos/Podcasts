#!/usr/bin/env bash
# Runner-local CA and loopback leaf. Only the disposable simulator trusts it.
set -euo pipefail
umask 077
cd "$1"
cat > config.cnf <<'CFG'
[req]
distinguished_name = dn
prompt = no
[dn]
CN = Simulator local CA
[ca_ext]
basicConstraints = critical,CA:true
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
[leaf_ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = IP:127.0.0.1,DNS:localhost
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
CFG
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -sha256 -config config.cnf -extensions ca_ext \
  -keyout root.key -out root.pem 2>ca.log
openssl req -new -newkey rsa:2048 -nodes -sha256 -config config.cnf -subj '/CN=localhost' \
  -keyout server.key -out server.csr 2>leaf.log
openssl x509 -req -in server.csr -CA root.pem -CAkey root.key -CAcreateserial -days 1 \
  -sha256 -extfile config.cnf -extensions leaf_ext -out server.pem
openssl verify -CAfile root.pem server.pem
openssl x509 -in root.pem -outform der -out root.cer
rm root.key
