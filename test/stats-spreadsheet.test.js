const test = require('node:test');
const assert = require('node:assert/strict');
const DatabaseManager = require('../src/utils/Database');
const { resolveWebPermissions } = require('../src/web/middleware/auth');
const { displayValue, isValidFormula } = require('../src/web/public/js/spreadsheet-formulas');
const {
    columnName,
    parseCellReference,
    parseCsv,
    stringifyCsv,
    safeCsvCell
} = require('../src/utils/StatsSpreadsheet');

test('CSV parsing and serialization preserve quoted commas and newlines', () => {
    const rows = [
        ['name', 'note'],
        ['member, one', 'said "hello"\nagain']
    ];
    const csv = stringifyCsv(rows);
    assert.deepEqual(parseCsv(csv), rows);
    assert.deepEqual(parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
    assert.deepEqual(parseCsv('\uFEFF"a",""'), [['a', '']]);
    assert.throws(() => parseCsv('"unfinished'), /unclosed quoted field/);
    assert.throws(() => parseCsv('"quoted" trailing'), /after a closing quote/);
    assert.equal(safeCsvCell('=SUM(A1:A3)', true), '=SUM(A1:A3)');
    assert.equal(safeCsvCell('@import'), '\u0027@import');
    assert.equal(safeCsvCell('-15'), '-15');
    assert.equal(safeCsvCell('-cmd'), '\u0027-cmd');
});

test('spreadsheet cell references enforce grid bounds', () => {
    assert.equal(columnName(0), 'A');
    assert.equal(columnName(26), 'AA');
    assert.deepEqual(parseCellReference('CB250'), { row: 250, column: 80 });
    assert.equal(parseCellReference('CC1'), null);
    assert.equal(parseCellReference('A251'), null);
});

test('spreadsheet formulas evaluate ranges, arithmetic, counts, and cycles safely', () => {
    const cells = {
        A1: { value: '2' },
        A2: { value: '3' },
        B1: { value: '=SUM(A1:A3)' },
        B2: { value: '=A1+2*3' },
        B3: { value: '=COUNT(A1:A3)' },
        C1: { value: '=C2' },
        C2: { value: '=C1' }
    };
    assert.equal(displayValue('B1', cells.B1.value, cells), '5');
    assert.equal(displayValue('B2', cells.B2.value, cells), '8');
    assert.equal(displayValue('B3', cells.B3.value, cells), '2');
    assert.equal(displayValue('C1', cells.C1.value, cells), '#CYCLE!');
    assert.equal(displayValue('D1', '=1/0', cells), '#DIV/0!');
    assert.equal(isValidFormula('=SUM(A1:A3)'), true);
    assert.equal(isValidFormula('=HYPERLINK("https://example.com")'), false);
    assert.equal(isValidFormula('=A1', 'B1'), true);
});

test('workbooks own tabs and cells, and the final tab cannot be deleted', () => {
    const database = new DatabaseManager(':memory:');
    try {
        const workbook = database.createStatsWorkbook('Population Stats', '10000000000000001', 'Stats Lead');
        const [firstSheet] = database.getStatsSheets(workbook.id);
        const secondSheet = database.createStatsSheet(workbook.id, 'Trends');
        database.setStatsCell(firstSheet.id, 'A1', 'Population', { bold: true }, '10000000000000001');
        database.setStatsCell(firstSheet.id, 'A2', '=SUM(B1:B4)', {}, '10000000000000001');

        assert.equal(database.getStatsWorkbooks()[0].sheet_count, 2);
        assert.equal(database.getStatsCells(firstSheet.id)[0].style.bold, true);
        assert.equal(database.deleteStatsSheet(firstSheet.id), true);
        assert.throws(() => database.deleteStatsSheet(secondSheet.id), /at least one sheet/);
        assert.equal(database.deleteStatsWorkbook(workbook.id), true);
        assert.equal(database.getStatsWorkbook(workbook.id), null);
    } finally {
        database.db.close();
    }
});

test('Stats Team members and top-level staff can access spreadsheets without granting access to regular users', async () => {
    const previousEnv = {
        developer: process.env.DEVELOPER_USER_ID,
        guild: process.env.STAFF_GUILD_ID,
        statsRole: process.env.STATS_TEAM_ROLE_ID,
        trainingRole: process.env.STAFF_IN_TRAINING_ROLE_ID,
        staffRole: process.env.STAFF_ROLE_ID,
        headRole: process.env.STAFF_HEAD_ROLE_ID,
        ownerRole: process.env.OWNER_ROLE_ID
    };
    process.env.DEVELOPER_USER_ID = 'developer-id';
    process.env.STAFF_GUILD_ID = 'guild-id';
    process.env.STATS_TEAM_ROLE_ID = 'stats-role';
    delete process.env.STAFF_IN_TRAINING_ROLE_ID;
    delete process.env.STAFF_ROLE_ID;
    delete process.env.STAFF_HEAD_ROLE_ID;
    process.env.OWNER_ROLE_ID = 'owner-role';

    try {
        const roleAssignments = new Map([
            ['stats-member', new Set(['stats-role'])],
            ['regular-member', new Set()],
            ['owner-member', new Set(['owner-role'])]
        ]);
        const guild = {
            members: {
                fetch: async ({ user }) => ({ roles: { cache: roleAssignments.get(user) } })
            }
        };
        const client = {
            guilds: {
                cache: new Map([['guild-id', guild]]),
                fetch: async () => guild
            }
        };
        const statsPermissions = await resolveWebPermissions({ discordClient: client }, { id: 'stats-member' });
        const regularPermissions = await resolveWebPermissions({ discordClient: client }, { id: 'regular-member' });
        const ownerPermissions = await resolveWebPermissions({ discordClient: client }, { id: 'owner-member' });
        const developerPermissions = await resolveWebPermissions({ discordClient: client }, { id: 'developer-id' });

        assert.equal(statsPermissions.canManageStats, true);
        assert.equal(regularPermissions.canManageStats, false);
        assert.equal(developerPermissions.canManageStats, true);
        assert.equal(ownerPermissions.canManageStats, true);
        assert.equal(ownerPermissions.staffLevel, DatabaseManager.STAFF_LEVELS.OWNER);
        assert.equal(developerPermissions.staffLevel, DatabaseManager.STAFF_LEVELS.DEVELOPER);
    } finally {
        for (const [key, value] of Object.entries({
            DEVELOPER_USER_ID: previousEnv.developer,
            STAFF_GUILD_ID: previousEnv.guild,
            STATS_TEAM_ROLE_ID: previousEnv.statsRole,
            STAFF_IN_TRAINING_ROLE_ID: previousEnv.trainingRole,
            STAFF_ROLE_ID: previousEnv.staffRole,
            STAFF_HEAD_ROLE_ID: previousEnv.headRole,
            OWNER_ROLE_ID: previousEnv.ownerRole
        })) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});
