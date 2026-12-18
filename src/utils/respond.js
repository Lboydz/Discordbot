function ensurePeriod(content) {
  const text = String(content).trim();
  return /\.$/.test(text) ? text : `${text}.`;
}

async function success(context, caseId) {
  const content = ensurePeriod(caseId ? `Success ${caseId}` : "Success");

  if (context.interaction) {
    if (context.interaction.deferred || context.interaction.replied) {
      await context.interaction.editReply({ content });
    } else {
      await context.interaction.reply({ content, ephemeral: true });
    }
    return;
  }

  await context.message.reply(content);
}

async function failure(context, content = "Action failed") {
  content = ensurePeriod(content);

  if (context.interaction) {
    if (context.interaction.deferred || context.interaction.replied) {
      await context.interaction.editReply({ content });
    } else {
      await context.interaction.reply({ content, ephemeral: true });
    }
    return;
  }

  await context.message.reply(content);
}

async function reply(context, content) {
  content = ensurePeriod(content);

  if (context.interaction) {
    if (context.interaction.deferred || context.interaction.replied) {
      await context.interaction.editReply({ content });
    } else {
      await context.interaction.reply({ content, ephemeral: true });
    }
    return;
  }

  await context.message.reply({ content, allowedMentions: { parse: [] } });
}

module.exports = { ensurePeriod, failure, reply, success };
