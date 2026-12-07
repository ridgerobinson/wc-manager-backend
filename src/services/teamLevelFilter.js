// Filters matches by the event's first-team flag.
// TeamLevel: 'First' = first-team events only, 'Second' = all other events, anything else = no filter.
// Returns a fixed SQL fragment (no user input is interpolated), expecting the events table aliased as E.
export function teamLevelClause(TeamLevel) {
    if (TeamLevel === 'First') return ' AND E.isfirstteam = TRUE';
    if (TeamLevel === 'Second') return ' AND E.isfirstteam = FALSE';
    return '';
}
