import { UserError } from '../services/http.js';

// Runs a list query and its count query. Adds LIMIT/OFFSET to the list query unless GetAll is set.
export async function paginate(client, { baseQuery, countQuery, values = [], countValues = [], GetAll, PageNo, PageSize }) {
    if (!GetAll) {
        const offset = (PageNo - 1) * PageSize;
        baseQuery += ' LIMIT $' + (values.length + 1) + ' OFFSET $' + (values.length + 2);
        values.push(PageSize, offset);
    }

    const dataResult = await client.query(baseQuery, values);
    const countResult = await client.query(countQuery, countValues);

    const TotalRecords = +countResult.rows[0].count;
    const IsMoreResults = (PageSize * PageNo) < TotalRecords ? 1 : 0;

    return { rows: dataResult.rows, IsMoreResults, TotalRecords };
}

// Runs a write and fails with a user-facing message if it touched no rows
export async function requireRows(client, sql, values, message) {
    const result = await client.query(sql, values);
    if (result.rowCount === 0) throw new UserError(message);
    return result;
}

// Inserts or updates a row (update when id is set) and returns the saved row
export async function upsert(client, { id, update, insert }, message) {
    const [ sql, values ] = +id ? update : insert;
    const result = await requireRows(client, sql, values, message);
    return result.rows[0];
}
