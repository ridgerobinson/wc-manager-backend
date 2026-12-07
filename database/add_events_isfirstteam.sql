-- Marks whether an event (team + competition + season) is a first-team event.
-- It lives on the event, not the team, because the same team can be the first team in one
-- competition and not in another. Existing events default to FALSE until edited on the Events page.
-- Safe to re-run. Run this BEFORE deploying the backend that reads the column.

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS isfirstteam BOOLEAN NOT NULL DEFAULT FALSE;
