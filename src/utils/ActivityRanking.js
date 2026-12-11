const { randomInt } = require('crypto');
const { getWebChatUserId } = require('./WebChatMarker');
const { normalizeAgid } = require('./pot');
const { error } = require('./Console');

const XP_MIN = 15;
const XP_MAX = 25;
const COOLDOWN_SECONDS = 60;

function getLevelThreshold(level) {
    if (!Number.isInteger(level) || level < 0) throw new RangeError('Level must be a non-negative integer.');
    return level === 0 ? 0 : 5 * level * level + 50 * level + 100;
}

function getActivityProgress(totalXp) {
    let level = 0;
    while (totalXp >= getLevelThreshold(level + 1)) level++;

    const currentLevelXp = getLevelThreshold(level);
    const nextLevelXp = getLevelThreshold(level + 1);
    return {
        level,
        totalXp,
        currentLevelXp,
        nextLevelXp,
        progressXp: totalXp - currentLevelXp,
        requiredXp: nextLevelXp - currentLevelXp,
        progressPercent: Math.floor(((totalXp - currentLevelXp) / (nextLevelXp - currentLevelXp)) * 100)
    };
}

class ActivityRanking {
    constructor(client) {
        this.client = client;
        this.client.on('messageCreate', message => this.handleDiscordMessage(message));
    }

    handleDiscordMessage(message) {
        if (!message.guild) return;
        const communityChannels = new Set([
            process.env.BRIDGE_CHANNEL_ID,
            process.env.AI_CHAT_CHANNEL_ID || process.env.ALLOWED_CHANNEL_ID
        ].filter(Boolean));
        if (!communityChannels.has(message.channel.id)) return;

        if (message.author.id === this.client.user?.id) {
            const webEmbed = message.embeds.find(embed => getWebChatUserId(embed));
            const discordId = webEmbed && getWebChatUserId(webEmbed);
            if (discordId && webEmbed.description) {
                this.award(discordId, webEmbed.author?.name || 'Website user', 'website', webEmbed.description);
            }
            return;
        }

        if (message.author.bot || message.webhookId) return;
        this.award(
            message.author.id,
            message.author.globalName || message.author.username,
            'discord',
            message.cleanContent || message.content
        );
    }

    awardGameMessage(agid, playerName, content) {
        if (!agid) return;
        const linkedUser = this.client.database.getUserByAgid(normalizeAgid(agid));
        if (!linkedUser) return;

        const discordUser = this.client.users.cache.get(linkedUser.DID);
        this.award(
            linkedUser.DID,
            discordUser?.globalName || discordUser?.username || playerName,
            'game',
            content
        );
    }

    award(discordId, displayName, source, content) {
        if (typeof content !== 'string' || content.trim().length < 5) return;

        try {
            this.client.database.awardActivityXp(
                discordId,
                displayName || discordId,
                randomInt(XP_MIN, XP_MAX + 1),
                COOLDOWN_SECONDS
            );
        } catch (err) {
            error(`Could not award ${source} activity XP to ${discordId}:`, err);
        }
    }
}

module.exports = ActivityRanking;
module.exports.getLevelThreshold = getLevelThreshold;
module.exports.getActivityProgress = getActivityProgress;
module.exports.COOLDOWN_SECONDS = COOLDOWN_SECONDS;
