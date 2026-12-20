#!/bin/bash
# Snapshot everything the instance would lose on terminate: conversations, tickets, the embedding cache.
# Run on the instance:  bash /opt/smartdesk/deploy/ec2/backup.sh    → /opt/smartdesk/backups/smartdesk-<utc>.tar.gz
# Production: push the tarball to S3 (`aws s3 cp … s3://<bucket>/`) from an instance role, or mount data/ on its own EBS
# volume so it outlives the instance. A sandbox account may not allow either; the tarball still proves the point.
set -euo pipefail
cd /opt/smartdesk
mkdir -p backups
out="backups/smartdesk-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
tar czf "$out" data/ $(ls kb*/.index.json 2>/dev/null || true)
ls -la "$out"
