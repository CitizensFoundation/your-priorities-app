#!/bin/sh
# Exercise the built image's nginx.conf on its own loopback interface.
set -eu
docker run --rm --network none --tmpfs /root --entrypoint sh "${1:?Supply the Nginx image tag}" -eu -c '
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
    -subj /CN=localhost -addext subjectAltName=DNS:localhost \
    -keyout /root/private.pem -out /root/bundle.pem 2>/dev/null
  touch /etc/nginx/cloudflare_ips.conf
  nginx -V 2>&1 | head -n 3
  nginx -t
  ln -sf /tmp/access.log /var/log/nginx/access.log
  nginx -e /tmp/nginx-errors.log
  for mode in forced default; do
    set --
    if [ "$mode" = forced ]; then set -- -groups X25519MLKEM768; fi
    openssl s_client -connect 127.0.0.1:443 -servername localhost -verify_hostname localhost \
      -CAfile /root/bundle.pem -verify_return_error -tls1_3 -brief "$@" \
      </dev/null >/tmp/handshake 2>&1
    echo "$mode handshake"
    cat /tmp/handshake
    grep -q "Verification: OK" /tmp/handshake
    if [ "$mode" = forced ]; then grep -q "X25519MLKEM768" /tmp/handshake; fi
  done
  # With the upstream offline the redacted access log still records a 502.
  for path in /api/posts/diagnostic /user/accept/invite/test-invite-marker /api/users/register "/group/42?anonInvite=1&token=test-invite-marker"; do
    code=$(curl -s --noproxy "*" --cacert /root/bundle.pem -H "Host: test.evoly.ai" -o /dev/null -w "%{http_code}" "https://localhost$path")
    test "$code" = 502
  done
  grep -q "/api/posts/diagnostic" /tmp/nginx-errors.log
  grep -q "/authentication .* 502" /tmp/access.log
  curl -s --noproxy "*" --cacert /root/bundle.pem -H "Host: test.evoly.ai" \
    -H "Referer: https://test.evoly.ai/user/accept/invite/test-invite-marker" \
    -D /tmp/private-headers -o /dev/null https://localhost/api/posts/42
  grep -iq "^referrer-policy: no-referrer[[:space:]]*$" /tmp/private-headers
  if grep -q "test-invite-marker" /tmp/access.log /tmp/nginx-errors.log; then exit 1; fi
  # A named upstream must preserve login POSTs, paths and the forwarded host.
  echo "events {} http { server { listen 127.0.0.1:9080; location / { return 200 \"\$request_method \$request_uri \$http_host\"; } } }" >/tmp/fixture-upstream.conf
  nginx -c /tmp/fixture-upstream.conf -g "pid /tmp/fixture-upstream.pid;"
  result=$(curl -s --noproxy "*" --cacert /root/bundle.pem -H "Host: test.evoly.ai" \
    -d "fixture=1" "https://localhost/api/users/register?fixture=1")
  test "$result" = "POST /api/users/register?fixture=1 test.evoly.ai"
'
