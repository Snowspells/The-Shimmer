const { Client, Collection, Partials } = require("discord.js");
const CommandsHandler = require("./handler/CommandsHandler");
const { warn, error, info, success } = require("../utils/Console");
const config = require("../config");
const CommandsListener = require("./handler/CommandsListener");
const ComponentsHandler = require("./handler/ComponentsHandler");
const ComponentsListener = require("./handler/ComponentsListener");
const EventsHandler = require("./handler/EventsHandler");
const DatabaseManager = require('../utils/Database');
const AiChatbotPlugin = require('../plugins/ai-chatbot');
const TicketManager = require('../utils/TicketManager');
const ActivityRanking = require('../utils/ActivityRanking');

class DiscordBot extends Client {
    collection = {
        application_commands: new Collection(),
        message_commands: new Collection(),
        message_commands_aliases: new Collection(),
        components: {
            buttons: new Collection(),
            selects: new Collection(),
            modals: new Collection(),
            autocomplete: new Collection()
        }
    }
    rest_application_commands_array = [];
    login_attempts = 0;
    login_timestamp = 0;
    statusRotationInterval = null;
    statusMessages = [
        { name: 'The Shimmer Beckons', type: 4 },
        { name: 'The Shimmer Nurtures', type: 4 },
        { name: 'The Shimmer Watches', type: 4 }
    ];

    commands_handler = new CommandsHandler(this);
    components_handler = new ComponentsHandler(this);
    events_handler = new EventsHandler(this);
    database = new DatabaseManager();

    constructor() {
        super({
            intents: 3276799,
            partials: [
                Partials.Channel,
                Partials.GuildMember,
                Partials.Message,
                Partials.Reaction,
                Partials.User
            ],
            presence: {
                activities: [{
                    name: 'keep this empty',
                    type: 4,
                    state: 'The Shimmer Stirs'
                }]
            }
        });
        
        new CommandsListener(this);
        new ComponentsListener(this);
        this.ticketManager = new TicketManager(this);
        this.ticketManager.registerEvents();
        this.aiChatbot = new AiChatbotPlugin(this);
        this.activityRanking = new ActivityRanking(this);
    }

    startStatusRotation = () => {
        let index = 0;
        if (this.statusRotationInterval) clearInterval(this.statusRotationInterval);
        this.statusRotationInterval = setInterval(() => {
            this.user.setPresence({ activities: [this.statusMessages[index]] });
            index = (index + 1) % this.statusMessages.length;
        }, 30*1000);
    }

    stopStatusRotation = () => {
        if (this.statusRotationInterval) {
            clearInterval(this.statusRotationInterval);
            this.statusRotationInterval = null;
        }
    }

    connect = async () => {
        warn(`Attempting to connect to Discord... (${this.login_attempts + 1})`);

        this.login_timestamp = Date.now();

        try {
            await this.login(process.env.CLIENT_TOKEN);
            this.commands_handler.load();
            this.components_handler.load();
            this.events_handler.load();
            this.startStatusRotation();

            warn('Attempting to register application commands... (this might take a while!)');
            await this.commands_handler.registerApplicationCommands(config.development);
            success('Successfully registered application commands. For specific guild? ' + (config.development.enabled ? 'Yes' : 'No'));
        } catch (err) {
            error('Failed to connect to Discord, retrying...');
            error(err);
            this.login_attempts++;
            setTimeout(this.connect, 5000);
        }
    }
}

module.exports = DiscordBot;
