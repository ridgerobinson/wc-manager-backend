// Errors thrown on purpose (validation, "not found") carry a message meant for the user.
// Anything else - database errors in particular - is logged and replaced with a generic message,
// so SQL, table names and stack traces never reach the browser.
export class UserError extends Error {}

export const publicMessage = error => (error instanceof UserError ? error.message : 'Something went wrong. Try again.');

// Wraps an async (req) => result handler: sends { Response: 1, ...result } or { Response: 0, Error }
export const handle = fn => async (req, res) => {
    try {
        const result = await fn(req, res);
        if (!res.headersSent) res.send({ Response: 1, ...(result || {}) });
    } catch (error) {
        console.error(error);
        if (!res.headersSent) res.send({ Response: 0, Error: publicMessage(error) });
    }
};
