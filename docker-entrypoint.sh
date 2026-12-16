#!/usr/bin/env bash
# Requires bash, which the Ubuntu base image provides.
set -e

DEFAULT_UID=1000
DEFAULT_GID=1000

# Under `docker run --user`, the caller picked the uid. Skip all user setup,
# including PUID/PGID.
#
# pkg extracts native modules to $HOME/.cache/pkg. HOME is /config, which
# only uid 1000 can write when just /config/tunarr is mounted, so fall back
# to /tmp for any other uid.
if [ "$(id -u)" != "0" ]; then
    if [ -z "$HOME" ] || [ ! -w "$HOME" ]; then
        export HOME=/tmp
    fi
    exec "$@"
fi

PUID="${PUID:-$DEFAULT_UID}"
PGID="${PGID:-$DEFAULT_GID}"

for var in PUID PGID; do
    if ! [[ "${!var}" =~ ^[0-9]+$ ]]; then
        echo "error: $var must be a numeric id, got '${!var}'" >&2
        exit 1
    fi
done

# PUID=0 and PGID=0 keeps the pre-non-root behavior: skip user remapping,
# chown, and gosu so this escape hatch works even with dropped capabilities
# or a read-only /etc.
if [ "$PUID" = "0" ] && [ "$PGID" = "0" ]; then
    exec "$@"
fi

# Grant the tunarr user access to mounted hardware acceleration devices.
# A device group unknown inside the container gets a placeholder group with
# the host GID.
SUPP_GROUPS=""
for dev in \
    /dev/dri/renderD* \
    /dev/dri/card* \
    /dev/kfd \
    /dev/mpp_service \
    /dev/rga \
    /dev/dma_heap/*; do
    [ -e "$dev" ] || continue
    DEV_GID="$(stat -c '%g' "$dev")"
    DEV_GROUP="$(stat -c '%G' "$dev" 2>/dev/null || true)"
    if [ "$DEV_GROUP" = "UNKNOWN" ] || [ -z "$DEV_GROUP" ]; then
        groupadd -g "$DEV_GID" "devhw_$DEV_GID" 2>/dev/null || true
    fi
    case ",$SUPP_GROUPS," in
        *",$DEV_GID,"*) ;;
        *) SUPP_GROUPS="${SUPP_GROUPS:+$SUPP_GROUPS,}$DEV_GID" ;;
    esac
done

if [ "$PGID" != "$DEFAULT_GID" ]; then
    groupmod -o -g "$PGID" tunarr
fi

if [ "$PUID" != "$DEFAULT_UID" ]; then
    usermod -o -u "$PUID" tunarr
fi

if [ -n "$SUPP_GROUPS" ]; then
    usermod -aG "$SUPP_GROUPS" tunarr 2>/dev/null || true
fi

# Hand Tunarr's data directory to the tunarr user. Only files with the wrong
# owner are touched, so later boots are a read-only scan. Scope to the data
# directory rather than all of /config so a shared parent mount isn't chowned.
# Failure is a warning, because some mounts (root-squashed NFS, read-only)
# refuse chown but may still be usable.
DATA_DIR="${TUNARR_DATABASE_PATH:-/config/tunarr}"
if [ "${TUNARR_SKIP_CHOWN:-false}" != "true" ]; then
    if [ ! -d "$DATA_DIR" ]; then
        mkdir -p "$DATA_DIR" 2>/dev/null || true
    fi
    if [ -d "$DATA_DIR" ]; then
        if ! find "$DATA_DIR" \( ! -user "$PUID" -o ! -group "$PGID" \) \
            -exec chown -h "$PUID:$PGID" {} + ; then
            echo "warning: could not change ownership of every file in $DATA_DIR." \
                "Tunarr runs as $PUID:$PGID and may fail to write there." >&2
        fi
    fi
fi

# If HOME (/config) isn't writable by the remapped user (e.g., PUID != 1000
# with only /config/tunarr mounted, or TUNARR_SKIP_CHOWN=true), fall back to
# /tmp so pkg's native module cache can still be created. Pass HOME explicitly
# via `env` because `gosu <user>` resets HOME to the user's /etc/passwd entry
# (/nonexistent).
if [ -z "$HOME" ] || ! gosu tunarr test -w "$HOME"; then
    HOME=/tmp
fi

exec gosu tunarr env HOME="$HOME" "$@"
