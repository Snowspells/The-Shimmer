const { ApplicationCommandOptionType, MessageFlags } = require('discord.js');
const ApplicationCommand = require('../../structure/ApplicationCommand');
const { getActivityProgress } = require('../../utils/ActivityRanking');

module.exports = new ApplicationCommand({
    command: {
        name: 'rank',
        description: 'View your activity level or another member\'s rank',
        type: 1,
        options: [{
            name: 'user',
            description: 'The member whose activity rank to view',
            type: ApplicationCommandOptionType.User,
            required: false
        }]
    },
    options: { cooldown: 5000 },
    run: async (client, interaction) => {
        try {
            const target = interaction.options.getUser('user') || interaction.user;
            const activity = client.database.getActivityRank(target.id);
            if (!activity) {
                await interaction.reply({
                    content: `${target.id === interaction.user.id ? 'You have' : `${target.username} has`} not earned any activity XP yet.`,
                    flags: MessageFlags.Ephemeral,
                    allowedMentions: { parse: [] }
                });
                return;
            }

            const progress = getActivityProgress(activity.total_xp);
            await interaction.reply({
                content: `<@${target.id}> is **Level ${progress.level}** (Rank **#${activity.rank}**) with **${activity.total_xp} XP**. Next level: **${progress.progressXp}/${progress.requiredXp} XP**.`,
                allowedMentions: { parse: [] }
            });
        } catch (err) {
            const { error } = require('../../utils/Console');
            error('Activity rank command failed:', err);
            const reply = { content: 'Could not load activity rank right now.', flags: MessageFlags.Ephemeral };
            if (interaction.replied || interaction.deferred) await interaction.followUp(reply);
            else await interaction.reply(reply);
        }
    }
}).toJSON();
