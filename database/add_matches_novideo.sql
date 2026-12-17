-- Marks a match as having no video recorded, so Data health stops listing it under missing video.
-- Adding a video link to the match clears it again. Safe to re-run.
-- Run this BEFORE deploying the backend that reads the column.

ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS novideo BOOLEAN NOT NULL DEFAULT FALSE;
