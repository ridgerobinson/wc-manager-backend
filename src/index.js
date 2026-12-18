// Runs the API as a long-lived server (local development, or any host that runs `npm start`).
// On Vercel, api/index.js serves the same app as a function instead.
import app from './app.js';

const port = process.env.PORT || 3000;

process.on('uncaughtException', function (error) {
    console.error("Unhandled exception", error);
});

// Start the server
app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
});
