const { MessageFlags, escapeMarkdown } = require('discord.js');
const ApplicationCommand = require('../../structure/ApplicationCommand');
const { getActivityProgress } = require('../../utils/ActivityRanking');

module.exports = new ApplicationCommand({
    command: {
        name: 'leaderboard',
        description: 'Show the most active community members',
        type: 1
    },
    options: { cooldown: 5000 },
    run: async (client, interaction) => {
        try {
            const entries = client.database.getActivityLeaderboard(10);
            if (entries.length === 0) {
                await interaction.reply({
                    content: 'The activity leaderboard is empty so far.',
                    flags: MessageFlags.Ephemeral
                });
                return;
            }

            const lines = entries.map(entry => {
                const { level } = getActivityProgress(entry.total_xp);
                return `**#${entry.rank}** ${escapeMarkdown(entry.display_name)} — Level ${level} (${entry.total_xp} XP)`;
            });
            await interaction.reply({
                content: `**Community Activity Leaderboard**\n${lines.join('\n')}`,
                allowedMentions: { parse: [] }
            });
        } catch (err) {
            const { error } = require('../../utils/Console');
            error('Activity leaderboard command failed:', err);
            await interaction.reply({
                content: 'Could not load the activity leaderboard right now.',
                flags: MessageFlags.Ephemeral
            });
        }
    }
}).toJSON();
