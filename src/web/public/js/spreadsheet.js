(() => {
    const dataElement = document.getElementById('stats-sheet-data');
    const page = document.querySelector('.stats-sheet-page');
    if (!dataElement || !page) return;

    const data = JSON.parse(dataElement.textContent);
    const state = {
        workbook: data.workbook,
        sheets: data.sheets,
        activeSheetId: data.activeSheetId,
        cells: Object.fromEntries((data.cells || []).map(cell => [cell.cell_ref, {
            value: cell.value,
            style: cell.style || {}
        }])),
        selectedRef: 'A1',
        extraRows: 0,
        extraColumns: 0
    };

    const byId = id => document.getElementById(id);
    const status = byId('sheet-status');
    const gridHost = byId('spreadsheet-grid');
    const formulaBar = byId('formula-bar');
    const cellAddress = byId('cell-address');
    const sheetTabs = byId('sheet-tabs');
    let socket = null;
    let reconnectTimer = null;
    let saveSequence = 0;
    const cellSaveSequences = new Map();
    let pageUnloading = false;

    function showStatus(message, failed = false) {
        if (!status) return;
        status.textContent = message;
        status.classList.toggle('is-error', failed);
    }

    async function request(url, options = {}) {
        const response = await fetch(url, {
            credentials: 'same-origin',
            ...options,
            headers: {
                Accept: 'application/json',
                ...(options.body ? { 'Content-Type': 'application/json' } : {}),
                ...options.headers
            }
        });
        const result = response.headers.get('content-type')?.includes('application/json')
            ? await response.json()
            : null;
        if (!response.ok) throw new Error(result?.error || `Request failed (${response.status}).`);
        return result;
    }

    function sheetUrl(sheetId) {
        return `/stats-team/api/sheets/${encodeURIComponent(sheetId)}`;
    }

    function cellName(column, row) {
        let value = column + 1;
        let name = '';
        while (value > 0) {
            value--;
            name = String.fromCharCode(65 + (value % 26)) + name;
            value = Math.floor(value / 26);
        }
        return `${name}${row + 1}`;
    }

    function gridPosition(reference) {
        const match = /^([A-Z]{1,2})([1-9]\d{0,2})$/.exec(reference);
        if (!match) return null;
        let column = 0;
        for (const letter of match[1]) column = column * 26 + letter.charCodeAt(0) - 64;
        return { row: Number(match[2]), column };
    }

    function styleCell(input, style = {}) {
        input.style.fontWeight = style.bold ? 'bold' : '';
        input.style.fontStyle = style.italic ? 'italic' : '';
        input.style.color = style.textColor || '';
        input.style.backgroundColor = style.backgroundColor || '';
    }

    function setSelection(reference, input) {
        state.selectedRef = reference;
        if (cellAddress) cellAddress.textContent = reference;
        if (formulaBar && document.activeElement !== formulaBar) {
            formulaBar.value = state.cells[reference]?.value || '';
        }
        if (input) {
            byId('format-bold')?.classList.toggle('is-active', Boolean(state.cells[reference]?.style?.bold));
            byId('format-italic')?.classList.toggle('is-active', Boolean(state.cells[reference]?.style?.italic));
        }
    }

    function refreshCellDisplays(skipReference = null) {
        for (const input of gridHost?.querySelectorAll('[data-cell-ref]') || []) {
            const reference = input.dataset.cellRef;
            if (reference === skipReference) continue;
            const cell = state.cells[reference] || { value: '', style: {} };
            input.dataset.rawValue = cell.value || '';
            input.value = window.SpreadsheetFormulas.displayValue(reference, cell.value || '', state.cells);
            styleCell(input, cell.style);
        }
    }

    function renderGrid() {
        if (!gridHost || !state.activeSheetId) return;
        const positions = Object.keys(state.cells).map(gridPosition).filter(Boolean);
        const maxRow = Math.max(30, ...positions.map(position => position.row), 0);
        const maxColumn = Math.max(20, ...positions.map(position => position.column), 0);
        const rowCount = Math.min(250, maxRow + state.extraRows);
        const columnCount = Math.min(80, maxColumn + state.extraColumns);
        const table = document.createElement('table');
        table.className = 'stats-grid-table';
        const head = document.createElement('thead');
        const headerRow = document.createElement('tr');
        const corner = document.createElement('th');
        corner.className = 'stats-grid-corner';
        headerRow.append(corner);
        for (let column = 0; column < columnCount; column++) {
            const header = document.createElement('th');
            header.textContent = cellName(column, 0).replace(/\d/g, '');
            headerRow.append(header);
        }
        head.append(headerRow);
        table.append(head);

        const body = document.createElement('tbody');
        for (let row = 0; row < rowCount; row++) {
            const tr = document.createElement('tr');
            const rowHeader = document.createElement('th');
            rowHeader.textContent = String(row + 1);
            tr.append(rowHeader);
            for (let column = 0; column < columnCount; column++) {
                const reference = cellName(column, row);
                const cell = state.cells[reference] || { value: '', style: {} };
                const td = document.createElement('td');
                const input = document.createElement('input');
                input.type = 'text';
                input.value = window.SpreadsheetFormulas.displayValue(reference, cell.value || '', state.cells);
                input.dataset.rawValue = cell.value || '';
                input.dataset.cellRef = reference;
                input.setAttribute('aria-label', reference);
                styleCell(input, cell.style);
                input.addEventListener('focus', () => {
                    input.value = input.dataset.rawValue;
                    setSelection(reference, input);
                });
                input.addEventListener('input', () => {
                    input.dataset.dirty = 'true';
                    setSelection(reference, input);
                    if (formulaBar) formulaBar.value = input.value;
                });
                input.addEventListener('change', () => saveCell(reference, input.value, cell.style || {}));
                input.addEventListener('keydown', event => {
                    if (event.key === 'Enter') input.blur();
                });
                td.append(input);
                tr.append(td);
            }
            body.append(tr);
        }
        table.append(body);
        gridHost.replaceChildren(table);
        setSelection(state.selectedRef, gridHost.querySelector(`[data-cell-ref="${CSS.escape(state.selectedRef)}"]`));
    }

    async function saveCell(reference, value, style) {
        const sequence = ++saveSequence;
        const cellSequence = (cellSaveSequences.get(reference) || 0) + 1;
        cellSaveSequences.set(reference, cellSequence);
        showStatus('Saving…');
        try {
            const result = await request(`${sheetUrl(state.activeSheetId)}/cells/${encodeURIComponent(reference)}`, {
                method: 'PUT',
                body: JSON.stringify({ value, style })
            });
            if (cellSaveSequences.get(reference) === cellSequence) {
                state.cells[reference] = { value: result.cell.value, style: result.cell.style };
                const input = gridHost?.querySelector(`[data-cell-ref="${CSS.escape(reference)}"]`);
                if (input) {
                    input.dataset.dirty = '';
                    input.dataset.rawValue = result.cell.value;
                }
                refreshCellDisplays(document.activeElement?.dataset?.cellRef || null);
            }
            if (sequence === saveSequence) showStatus('All changes saved');
        } catch (error) {
            if (cellSaveSequences.get(reference) === cellSequence) {
                const input = gridHost?.querySelector(`[data-cell-ref="${CSS.escape(reference)}"]`);
                if (input && document.activeElement?.dataset?.cellRef !== reference) input.dataset.dirty = '';
                refreshCellDisplays(document.activeElement?.dataset?.cellRef || null);
            }
            if (cellSaveSequences.get(reference) === cellSequence) showStatus(`${reference}: ${error.message}`, true);
        }
    }

    function renderTabs() {
        if (!sheetTabs) return;
        sheetTabs.replaceChildren();
        for (const sheet of state.sheets) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `stats-sheet-tab${sheet.id === state.activeSheetId ? ' is-active' : ''}`;
            button.setAttribute('role', 'tab');
            button.setAttribute('aria-selected', String(sheet.id === state.activeSheetId));
            button.textContent = sheet.name;
            button.addEventListener('click', () => openSheet(sheet.id));
            sheetTabs.append(button);
        }
    }

    async function openSheet(sheetId) {
        try {
            const result = await request(sheetUrl(sheetId));
            state.activeSheetId = result.sheet.id;
            const url = new URL(window.location.href);
            url.searchParams.set('sheet', result.sheet.id);
            window.history.replaceState(null, '', url);
            state.cells = Object.fromEntries(result.cells.map(cell => [cell.cell_ref, {
                value: cell.value,
                style: cell.style || {}
            }]));
            state.selectedRef = 'A1';
            renderTabs();
            renderGrid();
            byId('csv-export').href = `${sheetUrl(sheetId)}/export`;
            showStatus('');
        } catch (error) {
            showStatus(error.message, true);
        }
    }

    function socketMessage(message) {
        if (message.type === 'stats_workbook_deleted' && message.workbookId === state.workbook?.id) {
            window.location.href = '/stats-team';
            return;
        }
        if (message.workbookId === state.workbook?.id && message.type === 'stats_sheet_added') {
            if (!state.sheets.some(sheet => sheet.id === message.sheet.id)) state.sheets.push(message.sheet);
            renderTabs();
            return;
        }
        if (message.workbookId === state.workbook?.id && message.type === 'stats_sheet_renamed') {
            const sheet = state.sheets.find(item => item.id === message.sheet.id);
            if (sheet) Object.assign(sheet, message.sheet);
            renderTabs();
            return;
        }
        if (message.workbookId === state.workbook?.id && message.type === 'stats_sheet_deleted') {
            state.sheets = state.sheets.filter(sheet => sheet.id !== message.sheetId);
            renderTabs();
            if (message.sheetId === state.activeSheetId && state.sheets.length > 0) {
                openSheet(state.sheets[0].id);
            }
            return;
        }
        if (message.type === 'stats_cell_updated' && message.workbookId === state.workbook?.id) {
            if (message.sheetId === state.activeSheetId) {
                const ref = message.cell.cell_ref;
                state.cells[ref] = { value: message.cell.value, style: message.cell.style || {} };
                const focusedInput = document.activeElement?.dataset?.cellRef === ref
                    ? document.activeElement
                    : null;
                const focusedCell = focusedInput?.dataset?.cellRef;
                if (focusedCell === ref) {
                    if (focusedInput.value !== focusedInput.dataset.rawValue) {
                        showStatus('Another editor changed this cell. Your edit will be saved when you leave it.', true);
                    } else {
                        focusedInput.dataset.rawValue = message.cell.value;
                        focusedInput.value = window.SpreadsheetFormulas.displayValue(ref, message.cell.value, state.cells);
                        if (formulaBar && document.activeElement !== formulaBar && state.selectedRef === ref) {
                            formulaBar.value = message.cell.value;
                        }
                        showStatus('Cell updated by another editor');
                    }
                } else {
                    refreshCellDisplays(focusedCell || null);
                }
            }
            return;
        }
        if (message.type === 'stats_sheet_replaced' && message.workbookId === state.workbook?.id &&
            message.sheetId === state.activeSheetId) {
            openSheet(state.activeSheetId);
        }
    }

    function connectSocket() {
        if (!state.workbook || !('WebSocket' in window)) return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(`${protocol}//${window.location.host}/ws/chat`);
        socket.addEventListener('open', () => {
            socket.send(JSON.stringify({ type: 'stats_subscribe', workbookId: state.workbook.id }));
        });
        socket.addEventListener('message', event => {
            try {
                socketMessage(JSON.parse(event.data));
            } catch {
                showStatus('Received an unreadable live update.', true);
            }
        });
        socket.addEventListener('close', () => {
            if (!pageUnloading) reconnectTimer = window.setTimeout(connectSocket, 3000);
        });
    }

    window.addEventListener('beforeunload', () => {
        pageUnloading = true;
        window.clearTimeout(reconnectTimer);
        if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'stats_unsubscribe' }));
        }
    }, { once: true });

    byId('workbook-select')?.addEventListener('change', event => {
        window.location.href = `/stats-team?workbook=${encodeURIComponent(event.target.value)}`;
    });

    byId('create-workbook')?.addEventListener('click', async () => {
        const name = window.prompt('Name the new workbook:')?.trim();
        if (!name) return;
        try {
            const result = await request('/stats-team/api/workbooks', {
                method: 'POST',
                body: JSON.stringify({ name })
            });
            window.location.href = `/stats-team?workbook=${result.workbook.id}`;
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    byId('delete-workbook')?.addEventListener('click', async () => {
        if (!state.workbook || !window.confirm(`Permanently delete "${state.workbook.name}" and all its sheets?`)) return;
        try {
            await request(`/stats-team/api/workbooks/${state.workbook.id}`, { method: 'DELETE' });
            window.location.href = '/stats-team';
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    byId('add-sheet')?.addEventListener('click', async () => {
        const name = window.prompt('Name the new tab:')?.trim();
        if (!name) return;
        try {
            const result = await request(`/stats-team/api/workbooks/${state.workbook.id}/sheets`, {
                method: 'POST',
                body: JSON.stringify({ name })
            });
            if (!state.sheets.some(sheet => sheet.id === result.sheet.id)) state.sheets.push(result.sheet);
            await openSheet(result.sheet.id);
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    byId('rename-sheet')?.addEventListener('click', async () => {
        const sheet = state.sheets.find(item => item.id === state.activeSheetId);
        if (!sheet) return;
        const name = window.prompt('Rename this tab:', sheet.name)?.trim();
        if (!name || name === sheet.name) return;
        try {
            const result = await request(sheetUrl(sheet.id), {
                method: 'PATCH',
                body: JSON.stringify({ name })
            });
            Object.assign(sheet, result.sheet);
            renderTabs();
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    byId('delete-sheet')?.addEventListener('click', async () => {
        const sheet = state.sheets.find(item => item.id === state.activeSheetId);
        if (!sheet || !window.confirm(`Delete the "${sheet.name}" tab?`)) return;
        try {
            await request(sheetUrl(sheet.id), { method: 'DELETE' });
            state.sheets = state.sheets.filter(item => item.id !== sheet.id);
            await openSheet(state.sheets[0].id);
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    byId('csv-import')?.addEventListener('change', async event => {
        const file = event.target.files?.[0];
        if (!file || !state.activeSheetId) return;
        if (!window.confirm('Importing this CSV will replace every cell in the current tab. Continue?')) {
            event.target.value = '';
            return;
        }
        try {
            const result = await request(`${sheetUrl(state.activeSheetId)}/import`, {
                method: 'POST',
                body: await file.text(),
                headers: { 'Content-Type': 'text/csv' }
            });
            showStatus(`Imported ${result.rows} rows.`);
            await openSheet(state.activeSheetId);
        } catch (error) {
            showStatus(error.message, true);
        } finally {
            event.target.value = '';
        }
    });

    byId('add-rows')?.addEventListener('click', () => {
        state.extraRows += 10;
        renderGrid();
    });
    byId('add-columns')?.addEventListener('click', () => {
        state.extraColumns += 5;
        renderGrid();
    });

    formulaBar?.addEventListener('input', () => {
        const input = gridHost?.querySelector(`[data-cell-ref="${CSS.escape(state.selectedRef)}"]`);
        if (!input) return;
        input.value = formulaBar.value;
        input.dataset.rawValue = formulaBar.value;
    });
    formulaBar?.addEventListener('change', () => {
        const existing = state.cells[state.selectedRef] || { style: {} };
        saveCell(state.selectedRef, formulaBar.value, existing.style || {});
    });

    function updateStyle(updates) {
        const existing = state.cells[state.selectedRef] || { value: '', style: {} };
        const style = { ...existing.style, ...updates };
        for (const [key, value] of Object.entries(style)) {
            if (value === false || value === '') delete style[key];
        }
        const input = gridHost?.querySelector(`[data-cell-ref="${CSS.escape(state.selectedRef)}"]`);
        const value = input?.dataset.dirty === 'true' ? input.value : existing.value;
        saveCell(state.selectedRef, value, style);
    }

    byId('format-bold')?.addEventListener('click', () => {
        updateStyle({ bold: !state.cells[state.selectedRef]?.style?.bold });
    });
    byId('format-italic')?.addEventListener('click', () => {
        updateStyle({ italic: !state.cells[state.selectedRef]?.style?.italic });
    });
    byId('text-color')?.addEventListener('change', event => updateStyle({ textColor: event.target.value }));
    byId('background-color')?.addEventListener('change', event => updateStyle({ backgroundColor: event.target.value }));

    if (state.workbook && state.activeSheetId) {
        renderTabs();
        renderGrid();
        byId('csv-export').href = `${sheetUrl(state.activeSheetId)}/export`;
        connectSocket();
    }
})();
