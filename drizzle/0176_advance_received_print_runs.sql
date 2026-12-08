UPDATE "print_runs" AS run
SET "status" = 'printing', "updated_at" = now()
WHERE run."status" = 'awaiting_payment'
  AND EXISTS (
    SELECT 1 FROM "print_payments" AS payment
    WHERE payment."run_id" = run."id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "print_payments" AS payment
    WHERE payment."run_id" = run."id" AND payment."paid_at" IS NULL
  );
