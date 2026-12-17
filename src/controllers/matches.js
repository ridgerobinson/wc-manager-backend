import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { getGoalTypes, getMatchDetail, getMatches, getMatchEventTypes, getMatchStatuses, getMatchTypes } from './matches/reads.js';
import { deleteMatch, deleteMatchEvent, deleteMatchVideo, insertEditMatch, insertEditMatchEvent, insertEditMatchRoster, insertEditMatchVideo, setMatchesNoVideo } from './matches/writes.js';

export var matchesController = () => {
    let api = Router();

    // deleteMatch and insertEditMatch run their own transaction: the calendar sync starts after it commits
    api.post('/deleteMatch', authenticate, handle(req => deleteMatch(req.body)));

    api.post('/deleteMatchEvent', authenticate, handle(req => withTransaction(client => deleteMatchEvent(client, req.body))));

    api.post('/deleteMatchVideo', authenticate, handle(req => withTransaction(client => deleteMatchVideo(client, req.body))));

    api.post('/goaltypes', authenticate, handle(() => withClient(getGoalTypes)));

    api.post('/insertEditMatch', authenticate, handle(req => insertEditMatch(req.body)));

    api.post('/insertEditMatchEvent', authenticate, handle(req => withTransaction(client => insertEditMatchEvent(client, req.body))));

    api.post('/insertEditMatchRoster', authenticate, handle(req => withTransaction(client => insertEditMatchRoster(client, req.body))));

    api.post('/insertEditMatchVideo', authenticate, handle(req => withTransaction(client => insertEditMatchVideo(client, req.body))));

    api.post('/match', authenticate, handle(req => withClient(client => getMatchDetail(client, req.body))));

    api.post('/matcheventtypes', authenticate, handle(() => withClient(getMatchEventTypes)));

    api.post('/matches', authenticate, handle(req => withClient(client => getMatches(client, req.body))));

    api.post('/matchstatuses', authenticate, handle(req => withClient(client => getMatchStatuses(client, req.body))));

    api.post('/setNoVideo', authenticate, handle(req => withTransaction(client => setMatchesNoVideo(client, req.body))));

    api.post('/matchtypes', authenticate, handle(req => withClient(client => getMatchTypes(client, req.body))));

    return api;
}
