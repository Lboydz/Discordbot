const fs = require("node:fs");
const path = require("node:path");
const { AttachmentBuilder } = require("discord.js");
const { RELATIVE_PREFIX, resolveImagePath } = require("./utils/autoresponderAssets");

const ROOT = path.join(__dirname, "..");
const MATCH_MODES = ["exact", "contains", "startsWith", "wholeWord", "regex"];
const MATCH_ALIASES = new Map([
  ["exact", "exact"],
  ["equals", "exact"],
  ["contains", "contains"],
  ["includes", "contains"],
  ["startswith", "startsWith"],
  ["starts", "startsWith"],
  ["start", "startsWith"],
  ["wholeword", "wholeWord"],
  ["whole-word", "wholeWord"],
  ["word", "wholeWord"],
  ["regex", "regex"],
  ["regexp", "regex"]
]);

const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[*+](?:[^()\\]|\\.)*\)\s*(?:[*+]|\{\d*,\})/;

function assertSafeRegex(pattern) {
  if (NESTED_QUANTIFIER.test(pattern)) {
    throw new Error("regex has nested quantifiers and may be too slow; simplify the pattern");
  }
}

function normalizeMatch(value) {
  const key = String(value === undefined || value === null ? "exact" : value).trim().toLowerCase();
  const match = MATCH_ALIASES.get(key);

  if (!match) {
    throw new Error(`Invalid match mode "${value}". Use one of: ${MATCH_MODES.join(", ")}`);
  }

  return match;
}

function normalizeTrigger(value) {
  const trigger = String(value === undefined || value === null ? "" : value).trim();

  if (!trigger) {
    throw new Error("trigger is required");
  }

  if (trigger.length > 200) {
    throw new Error("trigger must be 200 characters or fewer");
  }

  return trigger;
}

function normalizeResponses(value, { allowEmpty = false } = {}) {
  const list = Array.isArray(value) ? value : [value];
  const responses = list
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);

  if (responses.length === 0) {
    if (allowEmpty) {
      return [];
    }

    throw new Error("response or image is required");
  }

  if (responses.length > 20) {
    throw new Error("an entry can have at most 20 responses");
  }

  if (responses.some((response) => response.length > 2000)) {
    throw new Error("each response must be 2000 characters or fewer");
  }

  return responses;
}

function normalizeImage(value) {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw new Error("image must be a path string");
  }

  const image = value.trim().replace(/\\/g, "/").replace(/^\.\//, "");

  if (!image) {
    return null;
  }

  if (image.length > 300 || image.includes("..") || !image.startsWith(RELATIVE_PREFIX)) {
    throw new Error(`image must be a relative path inside ${RELATIVE_PREFIX}`);
  }

  return image;
}

function normalizeEntry(item, order, { allowEmptyResponse = false } = {}) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    throw new Error("entry must be an object");
  }

  const trigger = normalizeTrigger(item.trigger !== undefined ? item.trigger : item.key);
  const image = normalizeImage(item.image !== undefined ? item.image : item.file);
  const responses = normalizeResponses(
    item.response !== undefined ? item.response : item.responses !== undefined ? item.responses : item.reply,
    { allowEmpty: allowEmptyResponse || Boolean(image) }
  );
  const match = normalizeMatch(item.match !== undefined ? item.match : item.type);
  const ignoreCase = item.ignoreCase !== false;
  const enabled = item.enabled !== false;
  const priority = Number.isFinite(item.priority) ? Math.trunc(item.priority) : 0;

  if (match === "regex") {
    assertSafeRegex(trigger);

    try {
      new RegExp(trigger, ignoreCase ? "iu" : "u");
    } catch (error) {
      throw new Error(`invalid regex "${trigger}": ${error.message}`);
    }
  }

  return { trigger, responses, image, match, ignoreCase, enabled, priority, order };
}

function normalizeSource(data) {
  let source = data;

  if (typeof source === "function") {
    source = source();
  }

  if (source && typeof source.then === "function") {
    throw new Error("a .js source must export data or a synchronous function");
  }

  if (
    source
    && !Array.isArray(source)
    && typeof source === "object"
    && Object.prototype.hasOwnProperty.call(source, "entries")
  ) {
    source = source.entries;
  }

  let rawEntries;

  if (Array.isArray(source)) {
    rawEntries = source;
  } else if (source && typeof source === "object") {
    rawEntries = Object.entries(source).map(([trigger, value]) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return { trigger, ...value };
      }

      return { trigger, response: value };
    });
  } else {
    throw new Error("source must be an array, an entries object, or a trigger/response object");
  }

  const entries = [];

  for (let index = 0; index < rawEntries.length; index += 1) {
    try {
      entries.push(normalizeEntry(rawEntries[index], entries.length));
    } catch (error) {
      console.warn(`Autoresponder entry #${index + 1} skipped: ${error.message}`);
    }
  }

  return entries;
}

function formatEntry(entry) {
  const formatted = { trigger: entry.trigger };

  if (entry.responses.length === 1) {
    formatted.response = entry.responses[0];
  } else if (entry.responses.length > 1) {
    formatted.response = entry.responses;
  }

  if (entry.image) {
    formatted.image = entry.image;
  }

  formatted.match = entry.match;
  formatted.ignoreCase = entry.ignoreCase;

  if (!entry.enabled) {
    formatted.enabled = false;
  }

  if (entry.priority) {
    formatted.priority = entry.priority;
  }

  return formatted;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class Autoresponder {
  constructor(options = {}) {
    const file = options.file || "autoresponders.json";
    this.filePath = path.isAbsolute(file) ? file : path.join(ROOT, file);
    this.cooldownMs = Math.max(0, Number(options.cooldownSeconds === undefined ? 5 : options.cooldownSeconds)) * 1000;
    this.replyMode = options.reply !== false;
    this.isJson = path.extname(this.filePath).toLowerCase() === ".json";
    this.entries = [];
    this.loaded = false;
    this.lastMtimeMs = null;
    this.lastCheckAt = 0;
    this.cooldowns = new Map();
    this.regexCache = new Map();
    this.cleanupTimer = this.cooldownMs > 0
      ? setInterval(() => this.cleanupCooldowns(), Math.max(this.cooldownMs, 5000))
      : null;
    this.cleanupTimer?.unref?.();
  }

  get writable() {
    return this.isJson;
  }

  statMtime() {
    try {
      return fs.statSync(this.filePath).mtimeMs;
    } catch (error) {
      if (error.code === "ENOENT") {
        return null;
      }

      throw error;
    }
  }

  readSource() {
    if (this.isJson) {
      let text;

      try {
        text = fs.readFileSync(this.filePath, "utf8");
      } catch (error) {
        throw new Error(`Unable to read ${this.filePath}: ${error.message}`);
      }

      if (!text.trim()) {
        return [];
      }

      try {
        return JSON.parse(text);
      } catch (error) {
        throw new Error(`Invalid JSON in ${path.basename(this.filePath)}: ${error.message}`);
      }
    }

    let resolved;

    try {
      resolved = require.resolve(this.filePath);
      delete require.cache[resolved];
      const loaded = require(resolved);
      return typeof loaded === "function" ? loaded() : loaded;
    } catch (error) {
      throw new Error(`Unable to load ${path.basename(this.filePath)}: ${error.message}`);
    }
  }

  writeEntries(entries) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const payload = { entries: entries.map(formatEntry) };
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    fs.renameSync(tempPath, this.filePath);

    try {
      this.lastMtimeMs = this.statMtime();
    } catch {
      this.lastMtimeMs = null;
    }

    this.loaded = true;
  }

  load({ force = false } = {}) {
    const mtime = this.statMtime();

    if (!force && this.loaded && mtime !== null && mtime === this.lastMtimeMs) {
      return this.entries.length;
    }

    if (mtime === null) {
      if (!this.isJson) {
        throw new Error(`Autoresponder file not found: ${this.filePath}`);
      }

      this.entries = [];
      this.regexCache.clear();
      this.writeEntries([]);
      return 0;
    }

    const entries = normalizeSource(this.readSource());
    this.entries = entries;
    this.regexCache.clear();
    this.lastMtimeMs = mtime;
    this.loaded = true;
    return entries.length;
  }

  reload() {
    return this.load({ force: true });
  }

  refreshIfChanged() {
    const now = Date.now();

    if (now - this.lastCheckAt < 1000) {
      return;
    }

    this.lastCheckAt = now;

    if (!this.loaded) {
      try {
        this.load();
      } catch (error) {
        console.error(`Autoresponder load failed: ${error.message}`);
      }
      return;
    }

    let mtime;

    try {
      mtime = this.statMtime();
    } catch (error) {
      console.error(`Autoresponder stat failed: ${error.message}`);
      return;
    }

    if (mtime === null || mtime === this.lastMtimeMs) {
      return;
    }

    try {
      const total = this.load({ force: true });
      console.log(`Autoresponder reloaded ${total} entries from ${this.filePath}.`);
    } catch (error) {
      console.error(`Autoresponder reload failed: ${error.message}`);
    }
  }

  ensureWritable() {
    if (!this.writable) {
      throw new Error("This autoresponder source is read-only (.js). Use a .json file to edit from Discord");
    }
  }

  assertUnique(entry, ignoreIndex = -1) {
    const key = entry.trigger.toLowerCase();
    const duplicate = this.entries.find((existing, index) =>
      index !== ignoreIndex && existing.trigger.toLowerCase() === key
    );

    if (duplicate) {
      throw new Error(`An entry for "${entry.trigger}" already exists (${duplicate.match})`);
    }
  }

  // Validate an add request before the slash command downloads an attachment.
  checkEntry(input, { hasImage = false } = {}) {
    this.ensureWritable();
    this.load({ force: true });
    const entry = normalizeEntry(input, this.entries.length, { allowEmptyResponse: hasImage });
    this.assertUnique(entry);
    return entry;
  }

  addEntry(input) {
    this.ensureWritable();
    this.load({ force: true });
    const entry = normalizeEntry(input, this.entries.length);
    this.assertUnique(entry);
    const next = [...this.entries, entry];
    this.writeEntries(next);
    this.entries = next;
    return entry;
  }

  prepareEdit(trigger, patch, { hasImage = false } = {}) {
    const needle = String(trigger === undefined || trigger === null ? "" : trigger).trim().toLowerCase();
    const index = this.entries.findIndex((entry) => entry.trigger.toLowerCase() === needle);

    if (index === -1) {
      throw new Error(`No autoresponder entry for "${trigger}"`);
    }

    const current = this.entries[index];
    const data = {
      trigger: patch.trigger === undefined ? current.trigger : patch.trigger,
      response: patch.response === undefined ? current.responses : patch.response,
      image: patch.image === undefined ? current.image : patch.image,
      match: patch.match === undefined ? current.match : patch.match,
      ignoreCase: patch.ignoreCase === undefined ? current.ignoreCase : patch.ignoreCase,
      enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
      priority: patch.priority === undefined ? current.priority : patch.priority
    };
    const updated = normalizeEntry(data, index, {
      allowEmptyResponse: hasImage || Boolean(data.image)
    });
    this.assertUnique(updated, index);
    return { index, current, updated };
  }

  // Validate an edit request before the slash command downloads an attachment.
  checkEdit(trigger, patch, options = {}) {
    this.ensureWritable();
    this.load({ force: true });
    return this.prepareEdit(trigger, patch, options);
  }

  editEntry(trigger, patch) {
    this.ensureWritable();
    this.load({ force: true });
    const { index, updated } = this.prepareEdit(trigger, patch);
    const next = [...this.entries];
    next[index] = updated;
    this.writeEntries(next);
    this.entries = next;
    return updated;
  }

  removeEntry(trigger) {
    this.ensureWritable();
    this.load({ force: true });
    const needle = String(trigger === undefined || trigger === null ? "" : trigger).trim().toLowerCase();

    if (!needle) {
      throw new Error("trigger is required");
    }

    const next = this.entries.filter((entry) => entry.trigger.toLowerCase() !== needle);
    const removed = this.entries.length - next.length;

    if (removed === 0) {
      return 0;
    }

    this.writeEntries(next);
    this.entries = next;
    return removed;
  }

  listEntries() {
    this.refreshIfChanged();
    return this.entries.map((entry) => ({ ...entry, responses: [...entry.responses] }));
  }

  matches(entry, content) {
    const text = content.trim();
    const trigger = entry.ignoreCase ? entry.trigger.toLowerCase() : entry.trigger;
    const haystack = entry.ignoreCase ? text.toLowerCase() : text;

    switch (entry.match) {
      case "exact":
        return haystack === trigger;
      case "contains":
        return haystack.includes(trigger);
      case "startsWith":
        return haystack.startsWith(trigger);
      case "wholeWord":
        return this.getRegex(entry).test(text);
      case "regex":
        return this.getRegex(entry).test(text);
      default:
        return false;
    }
  }

  getRegex(entry) {
    const key = `${entry.match}:${entry.ignoreCase ? "i" : ""}:${entry.trigger}`;
    const cached = this.regexCache.get(key);

    if (cached) {
      return cached;
    }

    const pattern = entry.match === "wholeWord"
      ? `(?<![\\p{L}\\p{N}])${escapeRegExp(entry.trigger)}(?![\\p{L}\\p{N}])`
      : entry.trigger;
    const regex = new RegExp(pattern, entry.ignoreCase ? "iu" : "u");

    if (this.regexCache.size >= 200) {
      this.regexCache.clear();
    }

    this.regexCache.set(key, regex);
    return regex;
  }

  findMatch(content) {
    const matches = this.entries.filter((entry) => entry.enabled && this.matches(entry, content));
    matches.sort((left, right) => right.priority - left.priority || left.order - right.order);
    return matches[0] || null;
  }

  render(template, message) {
    const values = {
      "{user}": `<@${message.author.id}>`,
      "{username}": message.author.username,
      "{displayName}": message.member?.displayName || message.author.username,
      "{server}": message.guild?.name || "",
      "{channel}": message.channel?.name || ""
    };

    let output = String(template);

    for (const [token, value] of Object.entries(values)) {
      output = output.split(token).join(value);
    }

    return output;
  }

  async handleMessage(message) {
    if (!message?.content || !message.guild) {
      return false;
    }

    this.refreshIfChanged();
    const entry = this.findMatch(message.content);

    if (!entry) {
      return false;
    }

    if (this.cooldownMs > 0) {
      const key = `${message.channelId}:${entry.trigger.toLowerCase()}`;
      const now = Date.now();
      const expiresAt = this.cooldowns.get(key);

      if (expiresAt && expiresAt > now) {
        return false;
      }

      this.cooldowns.set(key, now + this.cooldownMs);
    }

    const template = entry.responses.length > 0
      ? entry.responses[Math.floor(Math.random() * entry.responses.length)]
      : null;
    const content = template ? this.render(template, message).slice(0, 2000).trim() : "";
    let files;

    if (entry.image) {
      const imagePath = resolveImagePath(entry.image);

      if (imagePath) {
        files = [new AttachmentBuilder(imagePath)];
      } else {
        console.error(`Autoresponder image not found: ${entry.image}`);
      }
    }

    if (!content && !files) {
      return false;
    }

    const payload = {
      allowedMentions: { parse: [], repliedUser: false },
      ...(content ? { content } : {}),
      ...(files ? { files } : {})
    };

    try {
      if (this.replyMode) {
        await message.reply(payload);
      } else {
        delete payload.allowedMentions.repliedUser;
        await message.channel.send(payload);
      }
    } catch (error) {
      console.error(`Autoresponder reply failed: ${error.message}`);
      return false;
    }

    return true;
  }

  cleanupCooldowns() {
    const now = Date.now();

    for (const [key, expiresAt] of this.cooldowns) {
      if (expiresAt <= now) {
        this.cooldowns.delete(key);
      }
    }
  }

  close() {
    clearInterval(this.cleanupTimer);
    this.cooldowns.clear();
    this.regexCache.clear();
  }
}

module.exports = { Autoresponder, MATCH_MODES };
