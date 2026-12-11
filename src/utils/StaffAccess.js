const DatabaseManager = require('./Database');

const ROLE_LEVELS = [
    { environmentVariable: 'STAFF_IN_TRAINING_ROLE_ID', level: DatabaseManager.STAFF_LEVELS.STAFF_IN_TRAINING },
    { environmentVariable: 'STAFF_ROLE_ID', level: DatabaseManager.STAFF_LEVELS.STAFF },
    { environmentVariable: 'STAFF_HEAD_ROLE_ID', level: DatabaseManager.STAFF_LEVELS.STAFF_HEAD },
    { environmentVariable: 'OWNER_ROLE_ID', level: DatabaseManager.STAFF_LEVELS.OWNER }
];

async function resolveStaffAccess(client, userId) {
    if (process.env.DEVELOPER_USER_ID && userId === process.env.DEVELOPER_USER_ID) {
        return { staffLevel: DatabaseManager.STAFF_LEVELS.DEVELOPER, roles: new Set() };
    }

    const guildId = process.env.STAFF_GUILD_ID;
    if (!guildId) throw new Error('STAFF_GUILD_ID is required to resolve configured Discord staff roles.');

    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId);
    let member;
    try {
        member = await guild.members.fetch({ user: userId, force: true });
    } catch (err) {
        if (Number(err.code) === 10007) {
            return { staffLevel: DatabaseManager.STAFF_LEVELS.MEMBER, roles: new Set() };
        }
        throw err;
    }

    const staffLevel = ROLE_LEVELS.reduce((highest, role) => {
        const roleId = process.env[role.environmentVariable];
        return roleId && member.roles.cache.has(roleId) ? Math.max(highest, role.level) : highest;
    }, DatabaseManager.STAFF_LEVELS.MEMBER);
    return { staffLevel, roles: member.roles.cache };
}

async function resolveStaffLevel(client, userId) {
    return (await resolveStaffAccess(client, userId)).staffLevel;
}

module.exports = { resolveStaffLevel, resolveStaffAccess };
