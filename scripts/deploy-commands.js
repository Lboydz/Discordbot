require("dotenv").config();

const { REST, Routes } = require("discord.js");
const config = require("../src/config");
const autoresponderCommand = require("../src/commands/autoresponder");

async function main() {
  if (!process.env.DISCORD_TOKEN) {
    throw new Error("DISCORD_TOKEN is missing from .env");
  }

  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const applicationId = process.env.DISCORD_CLIENT_ID || (await rest.get(Routes.user())).id;
  const body = [autoresponderCommand.data.toJSON()];

  if (config.guildId) {
    await rest.put(Routes.applicationGuildCommands(applicationId, config.guildId), { body });
    console.log(`Registered 1 guild command for ${config.guildId}.`);
  } else {
    await rest.put(Routes.applicationCommands(applicationId), { body });
    console.log("Registered 1 global command (may take up to 1 hour to appear).");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
