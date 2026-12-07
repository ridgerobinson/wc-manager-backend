// Round numbers worth celebrating, and how close counts as "coming up"
export const MILESTONES = {
    apps: { label: 'appearances', steps: [ 25, 50, 75, 100, 150, 200, 250, 300, 350, 400, 500 ], window: 5 },
    goals: { label: 'goals', steps: [ 10, 25, 50, 75, 100, 125, 150, 200, 250, 300 ], window: 3 },
    assists: { label: 'assists', steps: [ 10, 25, 50, 75, 100, 125, 150, 200 ], window: 3 },
    moms: { label: 'man of the match awards', steps: [ 5, 10, 15, 20, 25, 30, 40, 50 ], window: 1 }
};

const CLUB_MILESTONES = {
    games: { label: 'club matches', every: 50, window: 5 },
    wins: { label: 'club wins', every: 50, window: 5 },
    goals: { label: 'club goals', every: 250, window: 30 }
};

// Players count as active if they appeared in the last year; retired players' milestones aren't "coming up"
const ACTIVE_DAYS = 365;

export const nextStep = (value, steps) => steps.find(step => step > value) ?? null;

export function upcomingMilestones({ players, club, now = new Date() }) {
    const activeSince = new Date(now.getTime() - ACTIVE_DAYS * 24 * 60 * 60 * 1000);
    const Upcoming = [];

    for (const player of players) {
        if (!player.lastmatch || new Date(player.lastmatch) < activeSince) continue;

        for (const [ stat, { label, steps, window } ] of Object.entries(MILESTONES)) {
            const value = +player[stat] || 0;
            const target = nextStep(value, steps);
            if (target === null) continue;

            const remaining = target - value;
            if (remaining <= window) {
                Upcoming.push({ type: 'player', playerid: player.playerid, playername: player.playername, stat, label, value, target, remaining });
            }
        }
    }

    for (const [ stat, { label, every, window } ] of Object.entries(CLUB_MILESTONES)) {
        const value = +club?.[stat] || 0;
        const target = (Math.floor(value / every) + 1) * every;
        const remaining = target - value;
        if (remaining <= window) Upcoming.push({ type: 'club', stat, label, value, target, remaining });
    }

    // Closest first, relative to how far apart the steps are
    return Upcoming.sort((a, b) => (a.remaining / a.target) - (b.remaining / b.target));
}
