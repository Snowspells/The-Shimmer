(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.SpreadsheetFormulas = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
    function parseReference(reference) {
        const match = /^([A-Z]{1,2})([1-9]\d{0,2})$/.exec(reference);
        if (!match) return null;
        let column = 0;
        for (const letter of match[1]) column = column * 26 + letter.charCodeAt(0) - 64;
        const row = Number(match[2]);
        if (column > 80 || row > 250) return null;
        return { column: column - 1, row };
    }

    function columnName(index) {
        let value = index + 1;
        let name = '';
        while (value > 0) {
            value--;
            name = String.fromCharCode(65 + value % 26) + name;
            value = Math.floor(value / 26);
        }
        return name;
    }

    function cellName(column, row) {
        return `${columnName(column)}${row}`;
    }

    function tokenize(expression) {
        const tokens = [];
        let position = 0;
        while (position < expression.length) {
            const remaining = expression.slice(position);
            const whitespace = /^\s+/.exec(remaining);
            if (whitespace) {
                position += whitespace[0].length;
                continue;
            }
            const match = /^(?:(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|([A-Za-z]{1,2}[1-9]\d{0,2})|([A-Za-z]+)|([()+\-*/,:]))/.exec(remaining);
            if (!match) throw new Error('#ERROR!');
            const token = match[0];
            if (match[1]) tokens.push({ type: 'number', value: Number(token) });
            else if (match[2]) tokens.push({ type: 'reference', value: token.toUpperCase() });
            else if (match[3]) tokens.push({ type: 'identifier', value: token.toUpperCase() });
            else tokens.push({ type: token });
            position += token.length;
        }
        return tokens;
    }

    function cellNumber(reference, cells, visiting, validateOnly) {
        if (!parseReference(reference)) throw new Error('#REF!');
        if (validateOnly) return null;
        if (visiting.has(reference)) throw new Error('#CYCLE!');
        const cell = cells[reference];
        if (!cell || !String(cell.value ?? '').trim()) return null;
        const raw = String(cell.value).trim();
        if (raw.startsWith('=')) return evaluateFormula(reference, raw.slice(1), cells, visiting, false);
        const value = Number(raw);
        return Number.isFinite(value) ? value : Number.NaN;
    }

    function rangeValues(start, end, cells, visiting, validateOnly) {
        const startRef = parseReference(start);
        const endRef = parseReference(end);
        if (!startRef || !endRef) throw new Error('#REF!');
        if (validateOnly) return [];
        const values = [];
        for (let row = Math.min(startRef.row, endRef.row); row <= Math.max(startRef.row, endRef.row); row++) {
            for (let column = Math.min(startRef.column, endRef.column); column <= Math.max(startRef.column, endRef.column); column++) {
                values.push(cellNumber(cellName(column, row), cells, visiting, false));
            }
        }
        return values;
    }

    function evaluateFormula(reference, expression, cells, visiting, validateOnly = false) {
        visiting.add(reference);
        try {
            const tokens = tokenize(expression);
            let index = 0;
            const peek = () => tokens[index];
            const consume = type => {
                if (!peek() || peek().type !== type) throw new Error('#ERROR!');
                return tokens[index++];
            };
            const parseExpression = () => {
                let value = parseTerm();
                while (peek()?.type === '+' || peek()?.type === '-') {
                    const operator = tokens[index++].type;
                    const right = parseTerm();
                    value = operator === '+' ? value + right : value - right;
                }
                return value;
            };
            const parseTerm = () => {
                let value = parsePrimary();
                while (peek()?.type === '*' || peek()?.type === '/') {
                    const operator = tokens[index++].type;
                    const right = parsePrimary();
                    if (operator === '/' && right === 0) throw new Error('#DIV/0!');
                    value = operator === '*' ? value * right : value / right;
                }
                return value;
            };
            const parsePrimary = () => {
                if (peek()?.type === '+') {
                    index++;
                    return parsePrimary();
                }
                if (peek()?.type === '-') {
                    index++;
                    return -parsePrimary();
                }
                if (peek()?.type === 'number') return consume('number').value;
                if (peek()?.type === 'reference') {
                    return cellNumber(consume('reference').value, cells, visiting, validateOnly);
                }
                if (peek()?.type === '(') {
                    consume('(');
                    const value = parseExpression();
                    consume(')');
                    return value;
                }
                if (peek()?.type === 'identifier') return parseFunction();
                throw new Error('#ERROR!');
            };
            const parseFunction = () => {
                const name = consume('identifier').value;
                consume('(');
                const values = [];
                if (peek()?.type !== ')') {
                    do {
                        if (peek()?.type === 'reference' && tokens[index + 1]?.type === ':') {
                            const start = consume('reference').value;
                            consume(':');
                            const end = consume('reference').value;
                            values.push(...rangeValues(start, end, cells, visiting, validateOnly));
                        } else {
                            values.push(parseExpression());
                        }
                        if (peek()?.type !== ',') break;
                        consume(',');
                    } while (true);
                }
                consume(')');
                const numbers = values.filter(Number.isFinite);
                if (name === 'COUNT') return numbers.length;
                if (!['SUM', 'AVG', 'AVERAGE', 'MIN', 'MAX'].includes(name)) throw new Error('#NAME?');
                if (numbers.length === 0) return 0;
                if (name === 'SUM') return numbers.reduce((sum, value) => sum + value, 0);
                if (name === 'AVG' || name === 'AVERAGE') {
                    return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
                }
                if (name === 'MIN') return Math.min(...numbers);
                return Math.max(...numbers);
            };

            const parsed = parseExpression();
            if (index !== tokens.length) throw new Error('#ERROR!');
            const value = parsed ?? 0;
            if (!Number.isFinite(value)) throw new Error('#VALUE!');
            return value;
        } catch (error) {
            if (error.message.startsWith('#')) throw error;
            throw new Error('#ERROR!');
        } finally {
            visiting.delete(reference);
        }
    }

    function displayValue(reference, raw, cells) {
        if (!raw.startsWith('=')) return raw;
        try {
            const value = evaluateFormula(reference, raw.slice(1), cells, new Set());
            return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(8)));
        } catch (error) {
            return error.message.startsWith('#') ? error.message : '#ERROR!';
        }
    }

    function isValidFormula(raw, reference = 'ZZ999') {
        if (typeof raw !== 'string' || !raw.startsWith('=')) return true;
        try {
            evaluateFormula(reference, raw.slice(1), Object.create(null), new Set(), true);
            return true;
        } catch (error) {
            return !['#ERROR!', '#NAME?', '#REF!', '#CYCLE!'].includes(error.message);
        }
    }

    return { displayValue, isValidFormula };
});
