ALTER TABLE "lectio_user_links" ADD COLUMN "admin_confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Earlier shared sign-in created self-confirmed rows. Only the admin workflow
-- recorded a person_matched event in the same transaction as the match.
UPDATE "lectio_user_links" AS link
SET "admin_confirmed" = true
WHERE link.confirmed_by <> link.user_id OR EXISTS (
  SELECT 1 FROM "activity_log" AS event
  WHERE event.entity_type = 'lectio_connection'
    AND event.entity_id = link.connection_id
    AND event.action = 'lectio_person_matched'
    AND event.actor_id = link.user_id
    AND event.data->>'userId' = link.user_id
    AND event.data->>'remoteUserId' = link.remote_user_id
    AND event.created_at = link.created_at
);
--> statement-breakpoint
-- A later admin approval must not release commands or grants from a personal link.
UPDATE "lectio_operations" AS op
SET state = 'parked', last_error = 'person_match_removed'
FROM "lectio_user_links" AS link
WHERE op.connection_id = link.connection_id AND NOT link.admin_confirmed
  AND op.direction = 'out' AND op.kind IN ('assignment', 'source-file')
  AND (op.state = 'pending' OR op.kind = 'source-file')
  AND link.id::text IN (op.payload->>'actorMatchId', op.payload->>'assigneeMatchId');
