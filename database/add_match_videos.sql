-- Video links for a match. A match can have several (two halves, a Veo full game plus a
-- YouTube highlights cut, ...). The link is stored as given; the UI works out the provider
-- (Veo, Hudl, YouTube, ...) from the URL, so any site is accepted.
-- Deleting a match deletes its video links. Safe to re-run.
-- Run this BEFORE deploying the backend that reads the table.

CREATE TABLE IF NOT EXISTS public.match_videos (
    id SERIAL PRIMARY KEY,
    matchid INTEGER NOT NULL REFERENCES public.matches (id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    label TEXT NULL,
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITHOUT TIME ZONE NULL
);

CREATE INDEX IF NOT EXISTS idx_match_videos_matchid ON public.match_videos (matchid);

-- Same as the other tables: RLS on with no policies, so only the backend's own role reads it
ALTER TABLE public.match_videos ENABLE ROW LEVEL SECURITY;
