-- Add optional social handles to profiles for one-click contact swap.
ALTER TABLE "profiles" ADD COLUMN "github_handle" TEXT;
ALTER TABLE "profiles" ADD COLUMN "x_handle" TEXT;
