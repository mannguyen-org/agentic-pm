#!/usr/bin/env bash
# QA-01: dựng Postgres, Redis, Garage cho E2E full stack rồi khởi tạo Garage (layout, bucket, key).
# Chạy lại an toàn: bước nào đã làm thì bỏ qua.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=infra/e2e/env.sh
source infra/e2e/env.sh

$E2E_COMPOSE up -d --wait postgres redis
$E2E_COMPOSE up -d garage

garage() { $E2E_COMPOSE exec -T -e RUST_LOG=error garage /garage "$@"; }

for i in $(seq 1 30); do
  if node_id=$(garage node id -q 2>/dev/null); then break; fi
  [ "$i" = 30 ] && { echo "Garage không lên"; $E2E_COMPOSE logs garage | tail -20; exit 1; }
  sleep 1
done
node_id=${node_id%%@*}

if garage layout show 2>/dev/null | grep -q "No nodes currently have a role"; then
  garage layout assign -z e2e -c 1G "$node_id" >/dev/null
  garage layout apply --version 1 >/dev/null
fi
garage bucket info "$E2E_S3_BUCKET" >/dev/null 2>&1 || garage bucket create "$E2E_S3_BUCKET" >/dev/null
garage key info "$E2E_S3_KEY_ID" >/dev/null 2>&1 ||
  garage key import --yes -n e2e "$E2E_S3_KEY_ID" "$E2E_S3_SECRET" >/dev/null
garage bucket allow --read --write --owner "$E2E_S3_BUCKET" --key "$E2E_S3_KEY_ID" >/dev/null
echo "E2E: Postgres :5433, Redis :6380, Garage :3900 (bucket $E2E_S3_BUCKET) sẵn sàng"
