const MAX_ROWS = 250;
const MAX_COLUMNS = 80;
const MAX_CELL_LENGTH = 10000;

function columnName(index) {
    if (!Number.isInteger(index) || index < 0 || index >= MAX_COLUMNS) {
        throw new RangeError(`Column index must be between 0 and ${MAX_COLUMNS - 1}.`);
    }

    let value = index + 1;
    let name = '';
    while (value > 0) {
        value--;
        name = String.fromCharCode(65 + value % 26) + name;
        value = Math.floor(value / 26);
    }
    return name;
}

function parseCellReference(reference) {
    const match = /^([A-Z]{1,2})([1-9]\d{0,2})$/.exec(String(reference).toUpperCase());
    if (!match) return null;

    let column = 0;
    for (const letter of match[1]) column = column * 26 + letter.charCodeAt(0) - 64;
    const row = Number(match[2]);
    if (column > MAX_COLUMNS || row > MAX_ROWS) return null;
    return { row, column };
}

function parseCsv(text) {
    if (typeof text !== 'string' || text.length > 1024 * 1024) {
        throw new RangeError('CSV content must be a string no larger than 1 MB.');
    }
    if (text.startsWith('\uFEFF')) text = text.slice(1);

    const rows = [];
    let row = [];
    let value = '';
    let quoted = false;
    let quoteClosed = false;
    let fieldStarted = false;
    for (let index = 0; index < text.length; index++) {
        const character = text[index];
        if (quoted) {
            if (character === '"') {
                if (text[index + 1] === '"') {
                    value += '"';
                    index++;
                } else {
                    quoted = false;
                    quoteClosed = true;
                }
            } else {
                value += character;
            }
            continue;
        }

        if (quoteClosed && character !== ',' && character !== '\n' && character !== '\r') {
            throw new Error('CSV contains characters after a closing quote.');
        }
        if (character === '"' && !fieldStarted && value.length === 0) {
            quoted = true;
            fieldStarted = true;
        } else if (character === '"') {
            throw new Error('CSV contains an unexpected quote.');
        } else if (character === ',') {
            row.push(value);
            value = '';
            quoteClosed = false;
            fieldStarted = false;
        } else if (character === '\n' || character === '\r') {
            row.push(value);
            rows.push(row);
            row = [];
            value = '';
            quoteClosed = false;
            fieldStarted = false;
            if (character === '\r' && text[index + 1] === '\n') index++;
        } else {
            value += character;
            fieldStarted = true;
        }
    }
    if (quoted) throw new Error('CSV contains an unclosed quoted field.');
    if (row.length > 0 || value.length > 0 || fieldStarted) {
        row.push(value);
        rows.push(row);
    }
    if (rows.length > MAX_ROWS || rows.some(cells => cells.length > MAX_COLUMNS)) {
        throw new RangeError(`CSV is limited to ${MAX_ROWS} rows and ${MAX_COLUMNS} columns.`);
    }
    if (rows.some(cells => cells.some(cell => cell.length > MAX_CELL_LENGTH))) {
        throw new RangeError(`CSV cells are limited to ${MAX_CELL_LENGTH} characters.`);
    }

    return rows;
}

function stringifyCsv(rows) {
    return rows.map(row => row.map(value => {
        const text = String(value ?? '');
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join(',')).join('\r\n');
}

function safeCsvCell(value, preserveFormula = false) {
    const text = String(value ?? '');
    if (preserveFormula && text.startsWith('=')) return text;

    const numeric = /^\s*-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*$/.test(text);
    const formulaLike = /^[\u0000-\u0020]*[=+@]/.test(text) ||
        (/^[\u0000-\u0020]*-/.test(text) && !numeric);
    return formulaLike ? `'${text}` : text;
}

module.exports = {
    MAX_ROWS,
    MAX_COLUMNS,
    MAX_CELL_LENGTH,
    columnName,
    parseCellReference,
    parseCsv,
    stringifyCsv,
    safeCsvCell
};
