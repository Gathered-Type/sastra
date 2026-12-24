#!/bin/sh
# Start the app. With SHUTDOWN_DRAIN_SECONDS set, a stopped container first reports itself unhealthy at
# /api/health and keeps serving for that long, so a proxy that checks health can move visitors to the new
# version before this one stops accepting connections. Without it, the app stops right away.
drain="${SHUTDOWN_DRAIN_SECONDS:-0}"
[ "$drain" -gt 0 ] 2>/dev/null || exec node_modules/.bin/next start

# Keep this path in step with app/api/health/route.ts.
flag=/tmp/sastra-draining
rm -f "$flag"
stopping=
node_modules/.bin/next start &
child=$!
trap 'stopping=1; touch "$flag"; sleep "$drain"; kill -TERM "$child" 2>/dev/null' TERM INT
wait "$child"
status=$?
# The signal interrupts the first wait. The app then finishes its open requests.
if [ -n "$stopping" ]; then
  wait "$child"
  status=$?
fi
exit "$status"
