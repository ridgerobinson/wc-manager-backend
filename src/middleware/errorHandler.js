// Log the full error on the server; never send internals (SQL, stack traces) to the browser.
const errorHandlerMiddleware = (error, req, res, next) => {
    console.error(error);
    if (res.headersSent) return next(error);
    res.status(500).json({ Response: 0, Error: 'An error occurred' });
};

export default errorHandlerMiddleware;
