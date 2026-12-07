const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Runs fn until it succeeds, waiting baseDelayMs, then 3x that, then 9x... between attempts.
// shouldRetry(error) can stop early for errors that will never succeed (e.g. 404).
export async function withRetry(fn, { attempts = 4, baseDelayMs = 1000, shouldRetry = () => true, onRetry = () => {} } = {}) {
    let lastError;

    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await fn(attempt);
        } catch (error) {
            lastError = error;
            if (attempt === attempts || !shouldRetry(error)) break;

            onRetry(error, attempt);
            await sleep(baseDelayMs * 3 ** (attempt - 1));
        }
    }

    throw lastError;
}
