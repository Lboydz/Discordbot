require("dotenv").config();

const { Client, GatewayIntentBits, PermissionFlagsBits, REST, Routes } = require("discord.js");
const config = require("./src/config");
const autoresponderCommand = require("./src/commands/autoresponder");
const { Autoresponder } = require("./src/autoresponder");

if (!process.env.DISCORD_TOKEN) {
  throw new Error("DISCORD_TOKEN is missing. Copy .env.example to .env and paste your bot token there.");
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    // Required to read message content for the autoresponder.
    // Enable "Message Content Intent" in the Discord Developer Portal.
    GatewayIntentBits.MessageContent
  ]
});

client.config = config;
client.autoresponder = null;

if (config.autoresponder.enabled) {
  client.autoresponder = new Autoresponder(config.autoresponder);

  try {
    const total = client.autoresponder.load();
    console.log(`Autoresponder loaded ${total} entries from ${client.autoresponder.filePath}.`);
  } catch (error) {
    console.error("Autoresponder failed to load:", error.message);
  }
}

function canManageAutoresponder(interaction) {
  const { allowedUserIds, allowedRoleIds } = config;

  if (allowedUserIds.length === 0 && allowedRoleIds.length === 0) {
    return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
  }

  if (allowedUserIds.includes(interaction.user.id)) {
    return true;
  }

  const roleIds = interaction.member?.roles?.cache ? [...interaction.member.roles.cache.keys()] : [];
  return roleIds.some((roleId) => allowedRoleIds.includes(roleId));
}

async function registerSlashCommands(applicationId) {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const body = [autoresponderCommand.data.toJSON()];

  if (config.guildId) {
    await rest.put(Routes.applicationGuildCommands(applicationId, config.guildId), { body });
    console.log(`Registered slash command for guild ${config.guildId}.`);
  } else {
    await rest.put(Routes.applicationCommands(applicationId), { body });
    console.log("Registered global slash command (may take up to 1 hour to appear).");
  }
}

client.once("clientReady", async (bot) => {
  console.log(`Logged in as ${bot.user.tag}`);

  try {
    await registerSlashCommands(bot.application.id);
  } catch (error) {
    console.error("Could not register slash command (bot still runs):", error.message);
    console.error("You can retry manually with: npm run deploy");
  }
});

client.on("shardError", (error) => {
  if (error.message === "Used disallowed intents") {
    console.error(
      "Discord rejected a privileged intent. Enable Message Content Intent " +
      "in the Developer Portal (Bot > Privileged Gateway Intents), then restart."
    );
    return;
  }

  console.error("Discord gateway error:", error);
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== autoresponderCommand.name) {
    return;
  }

  if (!canManageAutoresponder(interaction)) {
    await interaction.reply({
      content: "You are not allowed to manage the autoresponder.",
      ephemeral: true
    }).catch(() => {});
    return;
  }

  await autoresponderCommand.executeSlash({ interaction, client });
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild || !client.autoresponder) {
    return;
  }

  if (config.guildId && message.guild.id !== config.guildId) {
    return;
  }
  // Cho phép nếu đúng ID người dùng HOẶC có role được phép
  const allowedUser = config.allowedUserIds.includes(message.author.id);
  const allowedRole = config.allowedRoleIds.some((roleId) => message.member?.roles.cache.has(roleId));

  if (!allowedUser && !allowedRole) {
    return;
  }

  try {
    await client.autoresponder.handleMessage(message);
  } catch (error) {
    console.error("Autoresponder failed:", error);
  }
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`Received ${signal}. Shutting down.`);
  client.autoresponder?.close?.();
  client.destroy();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

client.login(process.env.DISCORD_TOKEN).catch((error) => {
  console.error("Unable to log in:", error.message);
  client.autoresponder?.close?.();
  process.exitCode = 1;
});
