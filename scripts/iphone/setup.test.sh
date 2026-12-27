#!/usr/bin/env bash
# Exercise the wizard's issuer check offline. No developer credentials or keychain.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export HOME="$scratch" XDG_CONFIG_HOME="$scratch"
source "$(dirname "$0")/setup.sh"
mkdir -p "$KEEP"
cd "$KEEP"

# Both issuers have the same name. Only one actually signed the certificate.
for issuer in apple other; do
  openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout "$issuer.key" -subj '/CN=Fixture issuer' -days 2 -out "$issuer.pem" 2>/dev/null
done
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -keyout distribution.key -subj '/CN=Fixture leaf' -out request.csr 2>/dev/null
# Like a distribution certificate, this has a critical extension unknown to OpenSSL.
echo '1.3.6.1.4.1.32473.1=critical,DER:05:00' > extensions
openssl x509 -req -in request.csr -CA apple.pem -CAkey apple.key -set_serial 1 \
  -days 1 -extfile extensions -out distribution.pem 2>/dev/null
verify_distribution_issuer
mv other.pem apple.pem
if verify_distribution_issuer; then
  echo 'A certificate from another issuer was accepted' >&2
  exit 1
fi
