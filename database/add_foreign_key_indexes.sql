-- Indexes on the foreign-key columns the app joins and filters on.
-- Postgres does not create these automatically, so every lookup by match, event or player
-- currently scans the whole table. Safe to re-run; CONCURRENTLY avoids locking writes.
-- Run each statement on its own (CONCURRENTLY cannot run inside a transaction).

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_match_roster_matchid ON public.match_roster (matchid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_match_roster_playerid ON public.match_roster (playerid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_match_events_matchid ON public.match_events (matchid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_match_events_details_matcheventid ON public.match_events_details (matcheventid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_match_events_details_playerid ON public.match_events_details (playerid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_matches_eventid ON public.matches (eventid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_matches_opponentid ON public.matches (opponentid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_matches_matchdate ON public.matches (matchdate);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_events_teamid ON public.events (teamid);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_teams_clubid ON public.teams (clubid);
