const fs = require("node:fs");
const path = require("node:path");

const configPath = path.join(__dirname, "..", "config.json");
let raw;

try {
  raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
} catch (error) {
  throw new Error(`Unable to read config.json: ${error.message}`);
}

const snowflakePattern = /^\d{17,20}$/;

function optionalSnowflake(value, field) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }

  const text = String(value).trim();
  if (!snowflakePattern.test(text)) {
    throw new Error(`${field} must be a Discord snowflake ID (or empty)`);
  }

  return text;
}

function idArray(value, field) {
  if (value === undefined || value === null) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error(`${field} must be an array`);
  }

  return value.map((id, index) => {
    const text = String(id).trim();
    if (!snowflakePattern.test(text)) {
      throw new Error(`${field}[${index}] must be a Discord snowflake ID`);
    }
    return text;
  });
}

const guildId = optionalSnowflake(raw.guildId, "guildId");
const allowedUserIds = idArray(raw.allowedUserIds, "allowedUserIds");
const allowedRoleIds = idArray(raw.allowedRoleIds, "allowedRoleIds");

const ar = raw.autoresponder || {};
if (!ar || typeof ar !== "object" || Array.isArray(ar)) {
  throw new Error("autoresponder must be an object");
}
if (ar.enabled !== undefined && typeof ar.enabled !== "boolean") {
  throw new Error("autoresponder.enabled must be a boolean");
}
if (ar.reply !== undefined && typeof ar.reply !== "boolean") {
  throw new Error("autoresponder.reply must be a boolean");
}

const file = ar.file === undefined ? "autoresponders.json" : String(ar.file).trim();
if (!/\.(json|js)$/i.test(file)) {
  throw new Error("autoresponder.file must be a .json or .js path");
}

const cooldownSeconds = ar.cooldownSeconds === undefined ? 5 : ar.cooldownSeconds;
if (!Number.isInteger(cooldownSeconds) || cooldownSeconds < 0) {
  throw new Error("autoresponder.cooldownSeconds must be a non-negative integer");
}

module.exports = {
  // Empty/null = run in every server the bot is in.
  // Filled = only respond (and register slash commands) in that one server.
  guildId,
  // Empty both = only members with Manage Server can use /autoresponder.
  // Non-empty = only the listed users/roles can use /autoresponder.
  allowedUserIds,
  allowedRoleIds,
  autoresponder: {
    enabled: ar.enabled !== false,
    file,
    cooldownSeconds,
    reply: ar.reply !== false
  }
};
