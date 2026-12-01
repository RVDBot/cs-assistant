#!/bin/sh
# Runs as root only to hand the data volumes to the node user (existing volumes were
# created by root), then starts the app as node.
set -e
chown -R node:node /app/data /app/knowledge
exec su-exec node "$@"
