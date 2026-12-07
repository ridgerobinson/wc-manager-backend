// Loads .env before any other module reads process.env (imports are evaluated in order, before this file's code)
import 'dotenv/config';

import bodyParser from 'body-parser';
import express from 'express';

import apiRoutes from './routes/index.js';

import errorHandlerMiddleware from './middleware/errorHandler.js';

let app = express();
const port = process.env.PORT || 3000;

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

process.on('uncaughtException', function (error) {
    console.error("Unhandled exception", error);
});

// Start the server
app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
});
