const { SlashCommandBuilder } = require("discord.js");
const { saveAttachment, deleteImage } = require("../utils/autoresponderAssets");
const { failure, reply } = require("../utils/respond");

// Owner decision: autoresponder prefix commands (`.ar ...`) are no longer
// maintained or supported. Autoresponder management is slash-command only
// from now on (`/autoresponder ...`), which is easier to use.
// Do not add new dot-prefix aliases or handlers to this command.

const MATCH_CHOICES = [
  { name: "Exact message", value: "exact" },
  { name: "Contains text", value: "contains" },
  { name: "Starts with text", value: "startsWith" },
  { name: "Whole word", value: "wholeWord" },
  { name: "Regex", value: "regex" }
];

function getStore(client) {
  if (!client.autoresponder) {
    throw new Error("Autoresponder is disabled in config.json (autoresponder.enabled = false)");
  }

  return client.autoresponder;
}

function clip(value, maxLength) {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function formatList(entries) {
  if (entries.length === 0) {
    return "No autoresponder entries.";
  }

  const shown = entries.slice(0, 10);
  const lines = shown.map((entry, index) => {
    const response = entry.responses.length > 0 ? entry.responses.join(" / ") : "(image only)";
    const flags = [
      entry.match,
      entry.ignoreCase ? "ignore case" : "case sensitive",
      entry.enabled ? "enabled" : "disabled"
    ];

    if (entry.image) {
      flags.push("image");
    }

    return `${index + 1}. ${clip(entry.trigger, 40)} -> ${clip(response, 60)} (${flags.join(", ")})`;
  });

  if (entries.length > shown.length) {
    lines.push(`... and ${entries.length - shown.length} more.`);
  }

  const text = `Autoresponder entries (${entries.length}):\n${lines.join("\n")}`;
  return text.length > 1900 ? `${text.slice(0, 1897)}...` : text;
}

function cleanupImages(store, images) {
  const used = new Set(store.listEntries().map((entry) => entry.image).filter(Boolean));

  for (const image of images) {
    if (image && !used.has(image)) {
      deleteImage(image);
    }
  }
}

async function listEntries(context, store) {
  await reply(context, formatList(store.listEntries()));
}

async function reloadEntries(context, store) {
  const total = store.reload();
  await reply(context, `Reloaded ${total} autoresponder ${total === 1 ? "entry" : "entries"}`);
}

async function handleSlash({ interaction, client }) {
  const context = { interaction };

  try {
    const store = getStore(client);
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "add") {
      const trigger = interaction.options.getString("trigger", true);
      const response = interaction.options.getString("response");
      const attachment = interaction.options.getAttachment("image");

      if (!response && !attachment) {
        throw new Error("Provide a response, an image, or both");
      }

      const match = interaction.options.getString("match") || "exact";
      const ignoreCase = interaction.options.getBoolean("ignore_case") !== false;

      // Validate before downloading the attachment so a bad trigger or duplicate
      // does not waste bandwidth and leave an orphan file on disk.
      store.checkEntry(
        { trigger, response: response || undefined, match, ignoreCase },
        { hasImage: Boolean(attachment) }
      );

      const image = attachment ? await saveAttachment(attachment) : undefined;
      let entry;

      try {
        entry = store.addEntry({
          trigger,
          response: response || undefined,
          image,
          match,
          ignoreCase
        });
      } catch (error) {
        if (image) {
          deleteImage(image);
        }

        throw error;
      }

      await reply(context, `Added autoresponder "${entry.trigger}" (${entry.match})`);
      return true;
    }

    if (subcommand === "edit") {
      const trigger = interaction.options.getString("trigger", true);
      const patch = {};
      const response = interaction.options.getString("response");
      const match = interaction.options.getString("match");
      const ignoreCase = interaction.options.getBoolean("ignore_case");
      const enabled = interaction.options.getBoolean("enabled");
      const attachment = interaction.options.getAttachment("image");
      const removeImage = interaction.options.getBoolean("remove_image") === true;

      if (attachment && removeImage) {
        throw new Error("Choose either a new image or remove_image, not both");
      }

      if (response !== null) {
        patch.response = response;
      }

      if (match !== null) {
        patch.match = match;
      }

      if (ignoreCase !== null) {
        patch.ignoreCase = ignoreCase;
      }

      if (enabled !== null) {
        patch.enabled = enabled;
      }

      if (removeImage) {
        patch.image = null;
      }

      if (Object.keys(patch).length === 0 && !attachment && !removeImage) {
        throw new Error("Provide response, match, ignore_case, enabled, image, or remove_image to edit");
      }

      // Validate before downloading a replacement image.
      const { current: previous } = store.checkEdit(trigger, patch, { hasImage: Boolean(attachment) });

      let image;
      let updated;

      try {
        if (attachment) {
          image = await saveAttachment(attachment);
          patch.image = image;
        }

        updated = store.editEntry(trigger, patch);
      } catch (error) {
        if (image) {
          deleteImage(image);
        }

        throw error;
      }

      if (previous?.image && patch.image !== undefined && patch.image !== previous.image) {
        cleanupImages(store, [previous.image]);
      }

      await reply(context, `Updated autoresponder "${updated.trigger}" (${updated.match})`);
      return true;
    }

    if (subcommand === "remove") {
      const trigger = interaction.options.getString("trigger", true);
      const needle = trigger.trim().toLowerCase();
      const images = store.listEntries()
        .filter((entry) => entry.trigger.toLowerCase() === needle)
        .map((entry) => entry.image)
        .filter(Boolean);
      const removed = store.removeEntry(trigger);

      if (removed === 0) {
        await failure(context, `No autoresponder entry for "${trigger}"`);
        return true;
      }

      // Delete files before replying: a failed acknowledgement must not leave
      // orphaned images behind after the entries are already gone.
      cleanupImages(store, images);
      await reply(context, `Removed ${removed} autoresponder ${removed === 1 ? "entry" : "entries"} for "${trigger}"`);
      return true;
    }

    if (subcommand === "list") {
      await listEntries(context, store);
      return true;
    }

    if (subcommand === "reload") {
      await reloadEntries(context, store);
      return true;
    }

    throw new Error("Unknown autoresponder subcommand");
  } catch (error) {
    await failure(context, error.message);
    return false;
  }
}

const command = {
  name: "autoresponder",
  data: new SlashCommandBuilder()
    .setName("autoresponder")
    .setDescription("Manage automatic message replies")
    .addSubcommand((subcommand) => subcommand
      .setName("add")
      .setDescription("Add an autoresponder entry")
      .addStringOption((option) => option
        .setName("trigger")
        .setDescription("Text or regex to match")
        .setRequired(true)
        .setMaxLength(200))
      .addStringOption((option) => option
        .setName("response")
        .setDescription("Reply text (required unless an image is attached)")
        .setMaxLength(2000))
      .addAttachmentOption((option) => option
        .setName("image")
        .setDescription("Image to send (PNG, JPG, GIF, WEBP, max 8 MB)"))
      .addStringOption((option) => option
        .setName("match")
        .setDescription("How the trigger is matched (default: exact)")
        .addChoices(...MATCH_CHOICES))
      .addBooleanOption((option) => option
        .setName("ignore_case")
        .setDescription("Ignore letter case (default: true)")))
    .addSubcommand((subcommand) => subcommand
      .setName("edit")
      .setDescription("Edit an existing autoresponder entry")
      .addStringOption((option) => option
        .setName("trigger")
        .setDescription("Existing trigger to edit")
        .setRequired(true)
        .setMaxLength(200))
      .addStringOption((option) => option
        .setName("response")
        .setDescription("New reply text")
        .setMaxLength(2000))
      .addAttachmentOption((option) => option
        .setName("image")
        .setDescription("New image to replace the current one (max 8 MB)"))
      .addBooleanOption((option) => option
        .setName("remove_image")
        .setDescription("Remove the current image"))
      .addStringOption((option) => option
        .setName("match")
        .setDescription("New match mode")
        .addChoices(...MATCH_CHOICES))
      .addBooleanOption((option) => option
        .setName("ignore_case")
        .setDescription("Ignore letter case"))
      .addBooleanOption((option) => option
        .setName("enabled")
        .setDescription("Enable or disable this entry")))
    .addSubcommand((subcommand) => subcommand
      .setName("remove")
      .setDescription("Remove autoresponder entries by trigger")
      .addStringOption((option) => option
        .setName("trigger")
        .setDescription("Trigger to remove")
        .setRequired(true)
        .setMaxLength(200)))
    .addSubcommand((subcommand) => subcommand
      .setName("list")
      .setDescription("List autoresponder entries"))
    .addSubcommand((subcommand) => subcommand
      .setName("reload")
      .setDescription("Reload the autoresponder file from disk")),
  async executeSlash({ interaction, client }) {
    return handleSlash({ interaction, client });
  }
};

module.exports = command;
