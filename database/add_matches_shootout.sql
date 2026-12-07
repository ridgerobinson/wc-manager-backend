-- Penalty shootouts: the match score stays the score after extra time (a tie),
-- and the shootout score is stored separately. NULL = no shootout.
ALTER TABLE public.matches
    ADD COLUMN IF NOT EXISTS pk_teamscore SMALLINT NULL,
    ADD COLUMN IF NOT EXISTS pk_opponentscore SMALLINT NULL;

-- Match 279 was a forfeit (3-0 awarded). Its squad rows are kept but ignored, like any forfeit.
UPDATE public.matches SET matchstatusid = 4, updated_at = NOW() WHERE id = 279 AND matchstatusid = 2;
