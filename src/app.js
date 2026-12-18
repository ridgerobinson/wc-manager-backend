// Loads .env before any other module reads process.env (imports are evaluated in order, before this file's code)
import 'dotenv/config';

import bodyParser from 'body-parser';
import express from 'express';

import apiRoutes from './routes/index.js';

import errorHandlerMiddleware from './middleware/errorHandler.js';

// The Express app, without a listening server: src/index.js runs it as a normal server,
// api/index.js hands it to Vercel as a serverless function.
const app = express();

// Middleware
app.use(bodyParser.json({
    limit: "100kb"
}));

// Routes
app.use('/api', apiRoutes);
app.use(errorHandlerMiddleware);

app.get('/', (req, res) => {
    res.send('Hello World');
});

app.get('/health', (req, res) => {
    res.status(200).send('Server is healthy!');
});

export default app;
