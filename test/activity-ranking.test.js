const test = require('node:test');
const assert = require('node:assert/strict');
const DatabaseManager = require('../src/utils/Database');
const ActivityRanking = require('../src/utils/ActivityRanking');
const { getActivityProgress, getLevelThreshold } = ActivityRanking;
const { createWebChatMarker } = require('../src/utils/WebChatMarker');

test('activity levels use the cumulative XP thresholds', () => {
    assert.equal(getLevelThreshold(1), 155);
    assert.equal(getActivityProgress(154).level, 0);
    assert.equal(getActivityProgress(155).level, 1);
    assert.equal(getActivityProgress(155).progressXp, 0);
});

test('activity XP cooldown is shared per account and leaderboard ranks are stable', () => {
    const database = new DatabaseManager(':memory:');
    try {
        const first = database.awardActivityXp('10000000000000001', 'Alex', 20, 60, 1000);
        const cooldown = database.awardActivityXp('10000000000000001', 'Alex', 25, 60, 1030);
        const afterCooldown = database.awardActivityXp('10000000000000001', 'Alex', 15, 60, 1060);
        database.awardActivityXp('10000000000000002', 'Blair', 40, 60, 1000);

        assert.deepEqual(first, { awarded: true, totalXp: 20, xp: 20 });
        assert.deepEqual(cooldown, { awarded: false, totalXp: 20 });
        assert.deepEqual(afterCooldown, { awarded: true, totalXp: 35, xp: 15 });
        assert.equal(database.getActivityRank('10000000000000001').rank, 2);
        assert.equal(database.getActivityLeaderboard(1)[0].discord_id, '10000000000000002');
    } finally {
        database.db.close();
    }
});

test('Discord, website, and linked in-game chat all award activity XP', () => {
    const previousEnv = {
        bridge: process.env.BRIDGE_CHANNEL_ID,
        community: process.env.AI_CHAT_CHANNEL_ID,
        fallback: process.env.ALLOWED_CHANNEL_ID
    };
    process.env.BRIDGE_CHANNEL_ID = 'discord-chat';
    process.env.AI_CHAT_CHANNEL_ID = 'website-chat';
    delete process.env.ALLOWED_CHANNEL_ID;

    const database = new DatabaseManager(':memory:');
    const botId = '99999999999999999';
    const client = {
        user: { id: botId },
        database,
        users: { cache: new Map() },
        on() {}
    };
    const ranking = new ActivityRanking(client);

    try {
        ranking.handleDiscordMessage({
            guild: {},
            channel: { id: 'discord-chat' },
            author: { id: '10000000000000001', globalName: 'Discord Member', username: 'discord', bot: false },
            cleanContent: 'Hello from Discord'
        });
        ranking.handleDiscordMessage({
            guild: {},
            channel: { id: 'website-chat' },
            author: { id: botId, bot: true },
            embeds: [{
                footer: { text: createWebChatMarker('10000000000000002') },
                author: { name: 'Website Member' },
                description: 'Hello from website chat'
            }]
        });
        database.createUser('10000000000000003', '123-456-789');
        ranking.awardGameMessage('123-456-789', 'Game Member', 'Hello from in-game chat');

        for (const discordId of [
            '10000000000000001',
            '10000000000000002',
            '10000000000000003'
        ]) {
            const activity = database.getActivityRank(discordId);
            assert.ok(activity);
            assert.ok(activity.total_xp >= 15 && activity.total_xp <= 25);
        }
    } finally {
        database.db.close();
        if (previousEnv.bridge === undefined) delete process.env.BRIDGE_CHANNEL_ID;
        else process.env.BRIDGE_CHANNEL_ID = previousEnv.bridge;
        if (previousEnv.community === undefined) delete process.env.AI_CHAT_CHANNEL_ID;
        else process.env.AI_CHAT_CHANNEL_ID = previousEnv.community;
        if (previousEnv.fallback === undefined) delete process.env.ALLOWED_CHANNEL_ID;
        else process.env.ALLOWED_CHANNEL_ID = previousEnv.fallback;
    }
});
