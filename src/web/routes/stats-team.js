const express = require('express');
const { requireStaff, WEB_PERMISSIONS, STAFF_LEVELS } = require('../middleware/auth');
const { error, info } = require('../../utils/Console');
const { isValidFormula } = require('../public/js/spreadsheet-formulas');
const {
    MAX_CELL_LENGTH,
    columnName,
    parseCellReference,
    parseCsv,
    stringifyCsv,
    safeCsvCell
} = require('../../utils/StatsSpreadsheet');

const router = express.Router();
const requireStatsTeam = requireStaff(WEB_PERMISSIONS.MANAGE_STATS);
const parseCsvBody = express.text({ type: 'text/csv', limit: '1mb' });

function parseId(value) {
    if (!/^\d+$/.test(String(value))) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateName(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) {
        return null;
    }
    return name;
}

function validateStyle(style) {
    if (style === undefined || style === null) return {};
    if (typeof style !== 'object' || Array.isArray(style)) throw new TypeError('Cell formatting is invalid.');

    const result = {};
    if (style.bold === true) result.bold = true;
    if (style.italic === true) result.italic = true;
    for (const key of ['textColor', 'backgroundColor']) {
        if (style[key] === undefined || style[key] === '') continue;
        if (typeof style[key] !== 'string' || !/^#[0-9a-f]{6}$/i.test(style[key])) {
            throw new TypeError('Cell colors must be six-digit hexadecimal values.');
        }
        result[key] = style[key].toLowerCase();
    }
    return result;
}

function canCreateWorkbook(req) {
    return req.webPermissions.staffLevel >= STAFF_LEVELS.OWNER;
}

function canDeleteWorkbook(req) {
    return req.webPermissions.staffLevel >= STAFF_LEVELS.DEVELOPER;
}

function loadSheet(req, res, next) {
    const sheetId = parseId(req.params.sheetId);
    if (!sheetId) return res.status(400).json({ error: 'Invalid sheet ID.' });
    const sheet = req.db.getStatsSheet(sheetId);
    if (!sheet) return res.status(404).json({ error: 'Sheet not found.' });
    req.statsSheet = sheet;
    next();
}

function reportFailure(res, message, err) {
    error(message, err);
    return res.status(500).json({ error: 'The spreadsheet operation could not be completed.' });
}

function parseCsvUpload(req, res, next) {
    parseCsvBody(req, res, err => {
        if (!err) return next();
        if (err.type === 'entity.too.large') {
            return res.status(413).json({ error: 'CSV uploads are limited to 1 MB.' });
        }
        next(err);
    });
}

function sheetPayload(db, sheet) {
    return {
        sheet,
        cells: db.getStatsCells(sheet.id).map(cell => ({
            cell_ref: cell.cell_ref,
            value: cell.value,
            style: cell.style,
            updated_by: cell.updated_by,
            updated_at: cell.updated_at
        }))
    };
}

router.get('/', requireStatsTeam, (req, res) => {
    const workbooks = req.db.getStatsWorkbooks();
    const requestedWorkbookId = parseId(req.query.workbook);
    const workbook = workbooks.find(item => item.id === requestedWorkbookId) || workbooks[0] || null;
    const sheets = workbook ? req.db.getStatsSheets(workbook.id) : [];
    const requestedSheetId = parseId(req.query.sheet);
    const sheet = sheets.find(item => item.id === requestedSheetId) || sheets[0] || null;
    const cells = sheet ? req.db.getStatsCells(sheet.id) : [];
    const data = {
        workbook: workbook ? { id: workbook.id, name: workbook.name } : null,
        workbooks: workbooks.map(({ id, name, sheet_count }) => ({ id, name, sheet_count })),
        sheets,
        activeSheetId: sheet?.id || null,
        cells
    };
    const serializedData = JSON.stringify(data)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026');

    res.render('stats-team', {
        user: req.session.user,
        permissions: req.webPermissions,
        workbooks,
        workbook,
        sheets,
        canCreateWorkbook: canCreateWorkbook(req),
        canDeleteWorkbook: canDeleteWorkbook(req),
        serializedData
    });
});

router.post('/api/workbooks', requireStatsTeam, (req, res) => {
    if (!canCreateWorkbook(req)) return res.status(403).json({ error: 'Only Owners and Developers can create workbooks.' });
    const name = validateName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Workbook name must contain 1 to 80 printable characters.' });
    try {
        const workbook = req.db.createStatsWorkbook(
            name,
            req.session.user.id,
            req.session.user.displayName || req.session.user.username || req.session.user.id
        );
        info(`Stats Team workbook "${name}" created by ${req.session.user.id} (${req.session.user.displayName || req.session.user.username || req.session.user.id}).`);
        res.status(201).json({ workbook });
    } catch (err) {
        reportFailure(res, 'Could not create Stats Team workbook:', err);
    }
});

router.delete('/api/workbooks/:workbookId', requireStatsTeam, (req, res) => {
    if (!canDeleteWorkbook(req)) return res.status(403).json({ error: 'Only Developers can delete workbooks.' });
    const workbookId = parseId(req.params.workbookId);
    if (!workbookId) return res.status(400).json({ error: 'Invalid workbook ID.' });
    try {
        const workbook = req.db.getStatsWorkbook(workbookId);
        if (!workbook) return res.status(404).json({ error: 'Workbook not found.' });
        if (!req.db.deleteStatsWorkbook(workbookId)) return res.status(404).json({ error: 'Workbook not found.' });
        req.webServer.broadcastStatsWorkbookEvent(workbookId, { type: 'stats_workbook_deleted' });
        info(`Stats Team workbook "${workbook.name}" (${workbookId}) deleted by ${req.session.user.id}.`);
        res.json({ success: true });
    } catch (err) {
        reportFailure(res, 'Could not delete Stats Team workbook:', err);
    }
});

router.post('/api/workbooks/:workbookId/sheets', requireStatsTeam, (req, res) => {
    const workbookId = parseId(req.params.workbookId);
    if (!workbookId) return res.status(400).json({ error: 'Invalid workbook ID.' });
    const name = validateName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Sheet name must contain 1 to 80 printable characters.' });
    try {
        const sheet = req.db.createStatsSheet(workbookId, name);
        req.webServer.broadcastStatsWorkbookEvent(workbookId, {
            type: 'stats_sheet_added',
            sheet
        });
        res.status(201).json({ sheet });
    } catch (err) {
        if (err.message === 'Workbook not found.') return res.status(404).json({ error: err.message });
        reportFailure(res, 'Could not create Stats Team sheet:', err);
    }
});

router.get('/api/sheets/:sheetId', requireStatsTeam, loadSheet, (req, res) => {
    try {
        res.json(sheetPayload(req.db, req.statsSheet));
    } catch (err) {
        reportFailure(res, 'Could not load Stats Team sheet:', err);
    }
});

router.patch('/api/sheets/:sheetId', requireStatsTeam, loadSheet, (req, res) => {
    const name = validateName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Sheet name must contain 1 to 80 printable characters.' });
    try {
        const sheet = req.db.renameStatsSheet(req.statsSheet.id, name);
        req.webServer.broadcastStatsWorkbookEvent(sheet.workbook_id, {
            type: 'stats_sheet_renamed',
            sheet
        });
        res.json({ sheet });
    } catch (err) {
        reportFailure(res, 'Could not rename Stats Team sheet:', err);
    }
});

router.delete('/api/sheets/:sheetId', requireStatsTeam, loadSheet, (req, res) => {
    try {
        if (!req.db.deleteStatsSheet(req.statsSheet.id)) return res.status(404).json({ error: 'Sheet not found.' });
        req.webServer.broadcastStatsWorkbookEvent(req.statsSheet.workbook_id, {
            type: 'stats_sheet_deleted',
            sheetId: req.statsSheet.id
        });
        res.json({ success: true });
    } catch (err) {
        if (err.message === 'A workbook must contain at least one sheet.') {
            return res.status(400).json({ error: err.message });
        }
        reportFailure(res, 'Could not delete Stats Team sheet:', err);
    }
});

router.put('/api/sheets/:sheetId/cells/:cellRef', requireStatsTeam, loadSheet, (req, res) => {
    const cellRef = String(req.params.cellRef).toUpperCase();
    if (!parseCellReference(cellRef)) return res.status(400).json({ error: 'Invalid cell reference.' });
    if (typeof req.body.value !== 'string' || req.body.value.length > MAX_CELL_LENGTH) {
        return res.status(400).json({ error: `Cell values must be text up to ${MAX_CELL_LENGTH} characters.` });
    }
    if (!isValidFormula(req.body.value, cellRef)) {
        return res.status(400).json({ error: 'Formula syntax or function is not supported.' });
    }

    try {
        const style = validateStyle(req.body.style);
        const cell = req.db.setStatsCell(
            req.statsSheet.id,
            cellRef,
            req.body.value,
            style,
            req.session.user.id
        );
        req.webServer.broadcastStatsWorkbookEvent(req.statsSheet.workbook_id, {
            type: 'stats_cell_updated',
            sheetId: req.statsSheet.id,
            cell
        });
        res.json({ cell });
    } catch (err) {
        if (err instanceof TypeError) return res.status(400).json({ error: err.message });
        reportFailure(res, 'Could not save Stats Team cell:', err);
    }
});

router.post(
    '/api/sheets/:sheetId/import',
    requireStatsTeam,
    loadSheet,
    parseCsvUpload,
    (req, res) => {
        try {
            const rows = parseCsv(req.body);
            if (rows.length === 0) return res.status(400).json({ error: 'The CSV file is empty.' });
            const cells = [];
            for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
                for (let columnIndex = 0; columnIndex < rows[rowIndex].length; columnIndex++) {
                    const value = rows[rowIndex][columnIndex];
                    if (value !== '') {
                        const cellRef = `${columnName(columnIndex)}${rowIndex + 1}`;
                        if (!isValidFormula(value, cellRef)) {
                            return res.status(400).json({ error: 'CSV contains an unsupported or invalid formula.' });
                        }
                        cells.push({
                            cell_ref: cellRef,
                            value
                        });
                    }
                }
            }
            req.db.replaceStatsSheetCells(req.statsSheet.id, cells, req.session.user.id);
            req.webServer.broadcastStatsWorkbookEvent(req.statsSheet.workbook_id, {
                type: 'stats_sheet_replaced',
                sheetId: req.statsSheet.id
            });
            res.json({ success: true, rows: rows.length, cells: cells.length });
        } catch (err) {
            if (err instanceof RangeError || err instanceof TypeError || err.message.includes('CSV')) {
                return res.status(400).json({ error: err.message });
            }
            reportFailure(res, 'Could not import Stats Team CSV:', err);
        }
    }
);

router.get('/api/sheets/:sheetId/export', requireStatsTeam, loadSheet, (req, res) => {
    try {
        const values = new Map();
        let lastRow = 0;
        let lastColumn = 0;
        for (const cell of req.db.getStatsCells(req.statsSheet.id)) {
            const position = parseCellReference(cell.cell_ref);
            if (!position) continue;
            const formula = cell.value.startsWith('=') && isValidFormula(cell.value, cell.cell_ref);
            values.set(`${position.row}:${position.column}`, safeCsvCell(cell.value, formula));
            lastRow = Math.max(lastRow, position.row);
            lastColumn = Math.max(lastColumn, position.column);
        }
        const rows = Array.from({ length: lastRow }, (_, rowIndex) =>
            Array.from({ length: lastColumn }, (_, columnIndex) =>
                values.get(`${rowIndex + 1}:${columnIndex + 1}`) || ''
            )
        );
        const csv = stringifyCsv(rows);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="stats-sheet-${req.statsSheet.id}.csv"`);
        res.send(csv);
    } catch (err) {
        reportFailure(res, 'Could not export Stats Team CSV:', err);
    }
});

module.exports = router;
