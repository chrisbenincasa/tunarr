#!/usr/bin/env bash
# Fast container-level tests for docker-entrypoint.sh.
#
# Builds a minimal ubuntu:24.04 image with gosu and the exact user/HOME setup
# from the main Dockerfile, then exercises upgrade paths, PUID/PGID, shared
# /config mounts, TUNARR_SKIP_CHOWN, GPU device groups, --user, and PUID=0.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE_TAG="tunarr-entrypoint-test:local"

TMPDIR="$(mktemp -d)"
cleanup() {
    # Files inside TMPDIR may be owned by root or arbitrary UIDs from containers.
    docker run --rm --user 0 --entrypoint sh -v "$TMPDIR:/work" "$IMAGE_TAG" \
        -c 'rm -rf /work/* /work/.[!.]* /work/..?*' 2>/dev/null || true
    rm -rf "$TMPDIR"
}
trap cleanup EXIT

echo "Building minimal entrypoint test image..."
docker build -q -t "$IMAGE_TAG" -f - "$REPO_ROOT" <<'EOF'
FROM ubuntu:24.04
RUN apt-get update && \
    apt-get install -y --no-install-recommends gosu && \
    rm -rf /var/lib/apt/lists/*
RUN userdel -r ubuntu 2>/dev/null || true && \
    groupdel ubuntu 2>/dev/null || true && \
    groupadd -g 1000 tunarr && \
    useradd -u 1000 -g tunarr -s /bin/bash -d /nonexistent -M tunarr
RUN mkdir -p /config && chown tunarr:tunarr /config
ENV HOME=/config
COPY docker-entrypoint.sh /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]
EOF

PASS=0
FAIL=0

pass() {
    echo "  PASS: $1"
    PASS=$((PASS + 1))
}

fail() {
    echo "  FAIL: $1" >&2
    FAIL=$((FAIL + 1))
}

assert_eq() {
    local desc="$1" expected="$2" actual="$3"
    if [ "$expected" = "$actual" ]; then
        pass "$desc"
    else
        fail "$desc (expected '$expected', got '$actual')"
    fi
}

assert_contains() {
    local desc="$1" needle="$2" haystack="$3"
    if [[ "$haystack" == *"$needle"* ]]; then
        pass "$desc"
    else
        fail "$desc (expected output to contain '$needle', got '$haystack')"
    fi
}

# Helper to seed files with arbitrary ownership without needing sudo on the host.
seed_dir() {
    local host_dir="$1" script="$2"
    mkdir -p "$host_dir"
    docker run --rm --user 0 --entrypoint bash -v "$host_dir:/work" "$IMAGE_TAG" -c "$script"
}

echo ""
echo "1. Default startup (no volume)"
out="$(docker run --rm "$IMAGE_TAG" bash -c '
    echo "uid=$(id -u) gid=$(id -g) home=$HOME"
    test -w "$HOME" && echo "home_writable=yes"
    test -w /config/tunarr && echo "data_writable=yes"
')"
assert_contains "runs as 1000:1000 with HOME=/config" "uid=1000 gid=1000 home=/config" "$out"
assert_contains "HOME is writable" "home_writable=yes" "$out"
assert_contains "/config/tunarr is created and writable" "data_writable=yes" "$out"

echo ""
echo "2. Upgrade from root-owned /config/tunarr"
d="$TMPDIR/upgrade-root"
seed_dir "$d" 'touch /work/db.db && chown -R 0:0 /work'
out="$(docker run --rm -v "$d:/config/tunarr" "$IMAGE_TAG" bash -c '
    stat -c "%u:%g" /config/tunarr/db.db
    touch /config/tunarr/new.db && echo "wrote=yes"
')"
assert_contains "root-owned db.db chowned to 1000:1000" "1000:1000" "$out"
assert_contains "can write new file to /config/tunarr" "wrote=yes" "$out"

echo ""
echo "3. Custom PUID/PGID (1500:1500)"
d="$TMPDIR/custom-uid"
seed_dir "$d" 'touch /work/db.db && chown -R 0:0 /work'
out="$(docker run --rm -e PUID=1500 -e PGID=1500 -v "$d:/config/tunarr" "$IMAGE_TAG" bash -c '
    echo "id=$(id -u):$(id -g) home=$HOME owner=$(stat -c %u:%g /config/tunarr/db.db)"
    test -w "$HOME" && echo "home_writable=yes"
')"
assert_contains "runs as 1500:1500 with HOME=/tmp and chowned db" "id=1500:1500 home=/tmp owner=1500:1500" "$out"
assert_contains "fallback HOME is writable" "home_writable=yes" "$out"

echo ""
echo "4. Shared /config mount does not chown sibling apps (including uid 1000 files)"
d="$TMPDIR/shared-config"
seed_dir "$d" '
    mkdir -p /work/tunarr /work/other-app
    touch /work/tunarr/db.db /work/other-app/secret.txt /work/other-app/uid1000.txt
    chown -R 0:0 /work/tunarr
    chown 2000:2000 /work/other-app/secret.txt
    chown 1000:1000 /work/other-app/uid1000.txt
'
out="$(docker run --rm -e PUID=1500 -e PGID=1500 -v "$d:/config" "$IMAGE_TAG" bash -c '
    echo "tunarr=$(stat -c %u:%g /config/tunarr/db.db) other=$(stat -c %u:%g /config/other-app/secret.txt) uid1000=$(stat -c %u:%g /config/other-app/uid1000.txt)"
')"
assert_eq "only /config/tunarr is chowned, siblings untouched" "tunarr=1500:1500 other=2000:2000 uid1000=1000:1000" "$out"

echo ""
echo "5. TUNARR_SKIP_CHOWN=true with PUID=1500 still has writable HOME"
d="$TMPDIR/skip-chown"
seed_dir "$d" 'touch /work/db.db && chown -R 2000:2000 /work'
out="$(docker run --rm -e PUID=1500 -e PGID=1500 -e TUNARR_SKIP_CHOWN=true -v "$d:/config/tunarr" "$IMAGE_TAG" bash -c '
    echo "id=$(id -u):$(id -g) home=$HOME owner=$(stat -c %u:%g /config/tunarr/db.db)"
    test -w "$HOME" && echo "home_writable=yes"
')"
assert_contains "skips chown and falls back HOME=/tmp" "id=1500:1500 home=/tmp owner=2000:2000" "$out"
assert_contains "HOME is writable under TUNARR_SKIP_CHOWN" "home_writable=yes" "$out"

echo ""
echo "6. Custom TUNARR_DATABASE_PATH"
d="$TMPDIR/custom-db-path"
seed_dir "$d" 'touch /work/db.db && chown -R 0:0 /work'
out="$(docker run --rm -e PUID=1500 -e PGID=1500 -e TUNARR_DATABASE_PATH=/custom/data -v "$d:/custom/data" "$IMAGE_TAG" bash -c '
    stat -c "%u:%g" /custom/data/db.db
    touch /custom/data/ok && echo "wrote=yes"
')"
assert_contains "custom TUNARR_DATABASE_PATH chowned to 1500:1500" "1500:1500" "$out"
assert_contains "custom TUNARR_DATABASE_PATH is writable" "wrote=yes" "$out"

echo ""
echo "7. PUID=0 PGID=0 escape hatch (even with --cap-drop=ALL)"
d="$TMPDIR/root-escape"
seed_dir "$d" 'touch /work/keep.db && chown 2000:2000 /work/keep.db'
out="$(docker run --rm --cap-drop=ALL -e PUID=0 -e PGID=0 -v "$d:/config/tunarr" "$IMAGE_TAG" bash -c '
    echo "id=$(id -u):$(id -g) owner=$(stat -c %u:%g /config/tunarr/keep.db)"
')"
assert_eq "PUID=0 PGID=0 runs as root without chown or caps" "id=0:0 owner=2000:2000" "$out"

echo ""
echo "8. --user override skips PUID/PGID validation and falls back HOME=/tmp"
d="$TMPDIR/user-flag"
seed_dir "$d" 'chown -R 1500:1500 /work'
out="$(docker run --rm --user 1500:1500 -e PUID=notanumber -v "$d:/config/tunarr" "$IMAGE_TAG" bash -c '
    echo "id=$(id -u):$(id -g) home=$HOME"
    test -w "$HOME" && echo "home_writable=yes"
')"
assert_contains "--user 1500:1500 ignores PUID and sets HOME=/tmp" "id=1500:1500 home=/tmp" "$out"
assert_contains "--user HOME is writable" "home_writable=yes" "$out"

echo ""
echo "9. Invalid PUID fails fast with clear error"
set +e
err="$(docker run --rm -e PUID=abc "$IMAGE_TAG" true 2>&1)"
rc=$?
set -e
assert_eq "invalid PUID exits 1" "1" "$rc"
assert_contains "invalid PUID prints clear error" "error: PUID must be a numeric id" "$err"

echo ""
echo "10. GPU device supplementary groups (/dev/dri, /dev/kfd, /dev/mpp_service)"
d="$TMPDIR/fake-devs"
seed_dir "$d" '
    touch /work/renderD128 /work/kfd /work/mpp_service
    chown 0:4242 /work/renderD128
    chown 0:4243 /work/kfd
    chown 0:4244 /work/mpp_service
'
groups_out="$(docker run --rm \
    -v "$d/renderD128:/dev/dri/renderD128:ro" \
    -v "$d/kfd:/dev/kfd:ro" \
    -v "$d/mpp_service:/dev/mpp_service:ro" \
    "$IMAGE_TAG" id -G)"
assert_contains "adds /dev/dri/renderD128 GID 4242" "4242" "$groups_out"
assert_contains "adds /dev/kfd GID 4243" "4243" "$groups_out"
assert_contains "adds /dev/mpp_service GID 4244" "4244" "$groups_out"

echo ""
echo "11. Read-only /config/tunarr warns instead of aborting"
d="$TMPDIR/ro-config"
seed_dir "$d" 'touch /work/db.db && chown -R 0:0 /work'
out="$(docker run --rm -e PUID=1500 -e PGID=1500 -v "$d:/config/tunarr:ro" "$IMAGE_TAG" bash -c 'echo "started=$(id -u)"' 2>&1)"
assert_contains "warns when chown fails" "warning: could not change ownership" "$out"
assert_contains "still starts process as PUID" "started=1500" "$out"

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
