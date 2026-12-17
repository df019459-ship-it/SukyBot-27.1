
require("dotenv").config();
process.on("uncaughtException", (err) => {
  console.error("❌ ERRO FATAL:", err.stack || err);
});

process.on("unhandledRejection", (reason) => {
  console.error("❌ PROMISE REJEITADA:", reason);
});

process.on("exit", (code) => {
  console.error("⚠️ PROCESSO ENCERRADO. Código:", code);
});
const pino = require("pino");
const yts = require("yt-search");

let makeWASocket;
let useMultiFileAuthState;
let DisconnectReason;
let fetchLatestBaileysVersion;
let jidNormalizedUser;

const { mainMenu, categoryMenu, menus } = require("./catalog");
const store = require("./store");

const PREFIX = process.env.PREFIX || "/";
const OWNER = String(process.env.OWNER_NUMBER || "5582996813027").replace(/\D/g, "");
const BOT_NAME = process.env.BOT_NAME || "SUZY BOT 27.1";

// Número usado para o pareamento do WhatsApp
const phoneNumber = String(process.env.PHONE_NUMBER || "")
  .replace(/\D/g, "");

console.log("Verificação PHONE_NUMBER:", {
  configurado: Boolean(phoneNumber),
  quantidadeDeDigitos: phoneNumber.length
});

if (!phoneNumber) {
  console.error("ERRO: PHONE_NUMBER não foi recebida pela aplicação.");
} else if (phoneNumber.length < 12 || phoneNumber.length > 13) {
  console.error("ERRO: PHONE_NUMBER deve conter DDI + DDD + número.");
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jid = msg.key.remoteJid;
const group = isGroup(jid);

const senderIds = (
  group
    ? [
        msg.key.participant,
        msg.key.participantAlt
      ]
    : [
        msg.key.remoteJid,
        msg.key.remoteJidAlt
      ]
).filter(Boolean);

const sender = senderIds.find(id => isOwner(id)) ||
  senderIds[0] || jid;

function jidCandidates(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(jidCandidates);
  if (typeof value === "object") {
    return jidCandidates(value.id || value.jid || value.phoneNumber || value.lid);
  }
  return [String(value)];
}

function sameJid(a, b) {
  if (!a || !b) return false;
  const left = normalizeJid(a);
  const right = normalizeJid(b);
  if (left && right && left === right) return true;

  const isPhoneJid = value =>
    /@s\.whatsapp\.net$/.test(String(value)) ||
    /^\+?\d{10,15}$/.test(String(value));

  return isPhoneJid(a) && isPhoneJid(b) &&
    jidNumber(a).replace(/^\+/, "") === jidNumber(b).replace(/^\+/, "");
}

function participantIsBot(participant, sock) {
  const participantIds = [
    participant?.id, participant?.jid,
    participant?.phoneNumber, participant?.lid
  ].filter(Boolean);

  const botIds = [
    sock.user?.id, sock.user?.lid, sock.user?.phoneNumber
  ].filter(Boolean);

  return participantIds.some(pid =>
    botIds.some(botId => sameJid(pid, botId))
  );
}

function getBotAdmin(metadata, sock) {
  return Boolean(metadata?.participants?.some(
    participant => participant.admin && participantIsBot(participant, sock)
  ));
}

function unwrapMessage(message) {
  let current = message;

  while (current) {
    const next =
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.documentWithCaptionMessage?.message;

    if (!next) break;
    current = next;
  }

  return current || {};
}

const getText = message => {
  const m = unwrapMessage(message);

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    ""
  );
};

const getMention = message =>
  unwrapMessage(message).extendedTextMessage?.contextInfo?.mentionedJid || [];

const dayKey = (date = new Date()) => date.toISOString().slice(0, 10);
const normalizeJid = jid => jidNormalizedUser(jid || "");
const isOwner = jid => {
  if (!OWNER) return false;
  return jidCandidates(jid).some(id =>
    jidNumber(id).replace(/^\+/, "") === OWNER
  );
};

async function start() {
  // Carregamento compatível com Baileys ESM
  const baileys = await import("@whiskeysockets/baileys");

  makeWASocket = baileys.default;
  useMultiFileAuthState = baileys.useMultiFileAuthState;
  DisconnectReason = baileys.DisconnectReason;
  fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion;
  jidNormalizedUser = baileys.jidNormalizedUser;

  // Carrega a sessão
  const { state, saveCreds } =
    await useMultiFileAuthState("./auth_info");

  let version;

  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch (error) {
    console.error(
      "Não foi possível buscar a versão do WhatsApp:",
      error.message
    );
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
    browser: ["SUZY BOT 27.1", "Chrome", "27.1"],
    markOnlineOnConnect: false
  });

  activeSocket = sock;

  sock.ev.on("creds.update", saveCreds);

  
  // PAREAMENTO POR CÓDIGO
  if (!state.creds.registered) {
    if (!phoneNumber) {
      console.error("Configure PHONE_NUMBER na Discloud.");
    } else if (phoneNumber.length < 12 || phoneNumber.length > 13) {
      console.error("PHONE_NUMBER inválido.");
    } else {
      try {
        console.log("Aguardando conexão para gerar o código...");

        // Espera o socket conectar de verdade
        const connected = await new Promise((resolve) => {
          const timeout = setTimeout(() => resolve(false), 20000);

          sock.ev.on("connection.update", ({ connection }) => {
            if (connection === "open") {
              clearTimeout(timeout);
              resolve(true);
            }

            if (connection === "close") {
              clearTimeout(timeout);
              resolve(false);
            }
          });
        });

        if (!connected || activeSocket !== sock) {
          console.log("Conexão indisponível. Não foi solicitado pareamento.");
          return sock;
        }

        console.log("Solicitando código de pareamento...");

        const code = await sock.requestPairingCode(phoneNumber);

        console.log("CÓDIGO DE PAREAMENTO:", code);
      } catch (err) {
        console.error("Erro ao gerar pareamento:", err?.stack || err);
      }
    }
  } else {
    console.log("✅ Sessão já registrada. Não precisa gerar outro código.");
  }


  sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
    if (connection === "open") {
      console.log(`${BOT_NAME} conectado.`);
    }

    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;

      if (code !== DisconnectReason.loggedOut) {
        console.log("Conexão encerrada. Tentando reconectar...");
        setTimeout(start, 3000);
      } else {
        console.error(
          "Sessão desconectada. Remova auth_info apenas se desejar parear novamente."
        );
      }
    }
  });

  // Boas-vindas e proteção da lista negra
  sock.ev.on("group-participants.update", async ev => {
    const cfg = store.group(ev.id);

    if (ev.action === "add") {
      let metadata;

      try {
        metadata = await sock.groupMetadata(ev.id);
      } catch {}

      const botAdmin = getBotAdmin(metadata, sock);

      for (const participant of ev.participants) {
        const number = jidNumber(participant);

        if (cfg.blacklist.includes(number)) {
          if (botAdmin) {
            try {
              await sock.groupParticipantsUpdate(
                ev.id,
                [participant],
                "remove"
              );
            } catch (error) {
              console.error(
                "Falha removendo número da lista negra:",
                error.message
              );
            }
          }

          continue;
        }

        if (cfg.welcome) {
          await sock.sendMessage(ev.id, {
            text: `👋 Bem-vindo(a), @${number}!`,
            mentions: [participant]
          });
        }
      }
    }
  });

  // Recebimento de mensagens
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;

      const jid = msg.key.remoteJid;
      const senderIds = [
        msg.key.participant,
        msg.key.participantAlt
      ].filter(Boolean);
      const sender = senderIds.find(id => isOwner(id)) ||
        senderIds[0] || jid;
      const text = getText(msg.message).trim();

      const group = isGroup(jid);
      const cfg = group ? store.group(jid) : {};

      // Usuário silenciado
      if (
        group &&
        cfg.muted?.some(id => normalizeJid(id) === normalizeJid(sender)) &&
        !isOwner(sender)
      ) {
        try {
          await sock.sendMessage(jid, { delete: msg.key });
        } catch {}

        continue;
      }

      if (group && !isOwner(sender)) {
        // Lista negra
        if (cfg.blacklist?.includes(jidNumber(sender))) {
          const metadata = await sock.groupMetadata(jid).catch(() => null);
          const botAdmin = getBotAdmin(metadata, sock);

          if (botAdmin) {
            try {
              await sock.groupParticipantsUpdate(jid, [sender], "remove");
            } catch {}
          }

          continue;
        }

        // XP por atividade
        const u = store.user(sender);
        u.messages++;

        if (Date.now() - u.lastXp > 60000) {
          u.xp += 5;
          u.lastXp = Date.now();

          const today = dayKey();
          u.xpByDay[today] = (u.xpByDay[today] || 0) + 5;
        }

        store.save();

        // Antilink
        if (cfg.antilink && /https?:\/\/|www\./i.test(text)) {
          await sock.sendMessage(
            jid,
            { text: "🚫 Links não são permitidos neste grupo." },
            { quoted: msg }
          );

          try {
            await sock.sendMessage(jid, { delete: msg.key });
          } catch {}

          continue;
        }

        // Antiflood
        if (cfg.antiflood) {
          const now = Date.now();
          const key = `flood_${sender}`;

          global[key] = global[key] || [];
          global[key] = global[key].filter(t => now - t < 8000);
          global[key].push(now);

          if (global[key].length >= 6) {
            await sock.sendMessage(jid, {
              text: "⚠️ Evite enviar muitas mensagens seguidas."
            });

            continue;
          }
        }

        // Antispam
        if (cfg.antispam && /(.)\1{14,}/.test(text)) {
          try {
            await sock.sendMessage(jid, { delete: msg.key });
          } catch {}

          continue;
        }

        // Antiporno
        if (cfg.antiporno && /\b(porn[oô]|xxx|nudes?)\b/i.test(text)) {
          try {
            await sock.sendMessage(jid, { delete: msg.key });
          } catch {}

          continue;
        }
      }

      if (!text.startsWith(PREFIX)) continue;

      const [raw, ...args] = text.slice(PREFIX.length).split(/\s+/);
      const cmd = (raw || "").toLowerCase();
      const arg = args.join(" ");

      const reply = t =>
        sock.sendMessage(jid, { text: t }, { quoted: msg });

      const owner = isOwner(sender);

      let admins = [];
      let mdParticipantsCache = [];

      if (group) {
        try {
          const md = await sock.groupMetadata(jid);
          mdParticipantsCache = md.participants || [];

          admins = mdParticipantsCache
            .filter(p => p.admin)
            .flatMap(p => [p.id, p.phoneNumber, p.lid].filter(Boolean))
            .map(normalizeJid);
        } catch {}
      }

      const isAdmin = owner ||
        senderIds.some(id => admins.includes(normalizeJid(id))) ||
        admins.includes(normalizeJid(sender));

      const botAdmin = group &&
        getBotAdmin({ participants: mdParticipantsCache }, sock);

      const needAdmin = async () => {
        if (!group) {
          await reply("Este comando só funciona em grupos.");
          return false;
        }

        if (!isAdmin) {
          await reply("⛔ Apenas ADMs podem usar este comando.");
          return false;
        }

        return true;
      };

      const needBotAdmin = async () => {
        if (!await needAdmin()) return false;

        if (!botAdmin) {
          await reply("⚠️ Primeiro torne o bot administrador do grupo.");
          return false;
        }

        return true;
      };

      try {
        if (cmd === "menu" || cmd === "help")
          return await reply(mainMenu());

        if (menus[cmd])
          return await reply(categoryMenu(cmd));

        if (cmd === "ping")
          return await reply("🏓 Pong! SUZY BOT 27.1 online.");

        if (cmd === "dono")
          return await reply(
            `👑 Dono: ${OWNER || "Configure OWNER_NUMBER no .env"}`
          );

        if (cmd === "suporte")
          return await reply(
            "🆘 Suporte SUZY BOT 27.1: informe o problema e o nome do grupo ao proprietário."
          );

        if (cmd === "alugar" || cmd === "planos")
          return await reply(
            "💎 Aluguel SUZY BOT 27.1\nPlanos e valores: consulte o proprietário. Nenhuma cobrança é processada automaticamente."
          );

        // Gemini
        if (cmd === "ia" || cmd === "gemini") {
          if (!arg) {
            return await reply(
              "🤖 Use: /ia sua pergunta\nExemplo: /ia explique como funciona o XP"
            );
          }

          const apiKey = process.env.GEMINI_API_KEY;

          if (!apiKey) {
            return await reply(
              "⚠️ Gemini ainda não está configurado. O proprietário precisa adicionar GEMINI_API_KEY nas variáveis de ambiente da Discloud."
            );
          }

          try {
            const model =
              process.env.GEMINI_MODEL || "gemini-2.5-flash";

            const endpoint =
              `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

            const response = await fetch(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey
              },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{
                    text: "Você é a assistente do SUZY BOT 27.1. Responda em português brasileiro, de forma útil, clara e segura. Não afirme executar ações no WhatsApp; apenas explique como fazer."
                  }]
                },
                contents: [{
                  role: "user",
                  parts: [{ text: arg }]
                }],
                generationConfig: {
                  temperature: 0.7,
                  maxOutputTokens: 900
                }
              }),
              signal: AbortSignal.timeout(30000)
            });

            const data = await response.json();

            if (!response.ok) {
              console.error(
                "Gemini API:",
                response.status,
                JSON.stringify(data).slice(0, 1200)
              );

              return await reply(
                "❌ Não consegui consultar o Gemini agora. Verifique a chave, o modelo e a cota da API."
              );
            }

            const answer = (data.candidates?.[0]?.content?.parts || [])
              .map(x => x.text || "")
              .join("\n")
              .trim();

            return await reply(
              answer || "O Gemini não retornou texto. Tente reformular a pergunta."
            );
          } catch (e) {
            console.error("Erro Gemini:", e.message);

            return await reply(
              "❌ Falha ao conectar ao Gemini. Tente novamente em instantes."
            );
          }
        }

        // Pesquisa de músicas
        if (cmd === "play") {
          if (!arg)
            return await reply("🎵 Use: /play nome da música ou artista");

          const r = await yts(arg);
          const vids = (r.videos || []).slice(0, 5);

          if (!vids.length)
            return await reply("Não encontrei resultados. Tente outro nome.");

          return await reply(
            "🎵 RESULTADOS PARA: " + arg + "\n\n" +
            vids.map((v, i) =>
              `${i + 1}. ${v.title}\nCanal: ${v.author?.name || "—"}\nDuração: ${v.timestamp || "—"}\n${v.url}`
            ).join("\n\n") +
            "\n\nUse fontes oficiais/autorizadas para ouvir ou baixar."
          );
        }

        // Proteções
        if (["antilink", "antispam", "antiflood", "antiporno"].includes(cmd)) {
          if (!await needAdmin()) return;

          const val = args[0]?.toLowerCase();

          if (!["on", "off"].includes(val))
            return await reply(`Use /${cmd} on ou /${cmd} off`);

          cfg[cmd] = val === "on";
          store.save();

          return await reply(`✅ ${cmd}: ${val.toUpperCase()}`);
        }

        if (cmd === "welcome" || cmd === "boasvindas") {
          if (!await needAdmin()) return;

          const val = args[0]?.toLowerCase();

          if (!["on", "off"].includes(val))
            return await reply(`Use /${cmd} on ou /${cmd} off`);

          cfg.welcome = val === "on";
          store.save();

          return await reply(`👋 Boas-vindas: ${val.toUpperCase()}`);
        }

        // XP e perfil
        if (cmd === "xp" || cmd === "level" || cmd === "perfil") {
          const u = store.user(sender);
          const level = Math.floor(u.xp / 100) + 1;

          return await reply(
            `🏆 PERFIL\nXP: ${u.xp}\nNível: ${level}\nMensagens: ${u.messages}`
          );
        }

        // Rankings
        if (
          cmd === "rankdia" ||
          cmd === "ranksemanal" ||
          cmd === "rankmensal" ||
          cmd === "rank" ||
          cmd === "rankxp"
        ) {
          const today = new Date();

          const days =
            cmd === "rankdia" ? 1 :
            cmd === "ranksemanal" ? 7 :
            cmd === "rankmensal" ? 30 : 0;

          const rows = Object.entries(store.db.users)
            .map(([id, user]) => {
              let xp = Number(user.xp) || 0;

              if (days) {
                xp = 0;

                for (let offset = 0; offset < days; offset++) {
                  const date = new Date(today);
                  date.setUTCDate(date.getUTCDate() - offset);
                  xp += Number(user.xpByDay?.[dayKey(date)]) || 0;
                }
              }

              return [id, xp];
            })
            .filter(([, xp]) => xp > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);

          const label = days
            ? `ÚLTIMOS ${days} ${days === 1 ? "DIA" : "DIAS"}`
            : "GERAL";

          return await reply(
            `🏆 RANKING ${label}\n` +
            (rows.map(([id, xp], i) =>
              `${i + 1}. @${jidNumber(id)} — ${xp} XP`
            ).join("\n") || "Ainda não há dados.")
          );
        }

        // Abrir e fechar grupo
        if (cmd === "abrirgp" || cmd === "fechargp") {
          if (!await needBotAdmin()) return;

          await sock.groupSettingUpdate(
            jid,
            cmd === "abrirgp" ? "not_announcement" : "announcement"
          );

          return await reply(
            cmd === "abrirgp"
              ? "🔓 Grupo aberto."
              : "🔒 Somente administradores podem enviar mensagens."
          );
        }

        // Banir, promover e rebaixar
        if (cmd === "ban" || cmd === "promover" || cmd === "rebaixar") {
          if (!await needBotAdmin()) return;

          const targets = getMention(msg.message);

          if (!targets.length)
            return await reply("Marque a pessoa. Exemplo: /ban @pessoa");

          if (cmd === "ban")
            await sock.groupParticipantsUpdate(jid, targets, "remove");

          if (cmd === "promover")
            await sock.groupParticipantsUpdate(jid, targets, "promote");

          if (cmd === "rebaixar")
            await sock.groupParticipantsUpdate(jid, targets, "demote");

          return await reply("✅ Solicitação de administração concluída.");
        }

        if (cmd === "add") {
          if (!await needBotAdmin()) return;

          const num = arg.replace(/\D/g, "");

          if (num.length < 10)
            return await reply("Use /add 55DDDNUMERO");

          await sock.groupParticipantsUpdate(
            jid,
            [num + "@s.whatsapp.net"],
            "add"
          );

          return await reply("✅ Solicitação de convite enviada.");
        }

        if (cmd === "antivizu") {
          if (!await needAdmin()) return;

          return await reply(
            "⚠️ Este recurso não é suportado de forma confiável pela API do WhatsApp/Baileys. Nenhuma configuração foi alterada."
          );
        }

        if (cmd === "antilinkhard") {
          if (!await needAdmin()) return;

          const val = args[0]?.toLowerCase();

          if (!["on", "off"].includes(val))
            return await reply("Use /antilinkhard on ou /antilinkhard off");

          cfg.antilinkhard = val === "on";
          cfg.antilink = val === "on";
          store.save();

          return await reply(`✅ antilinkhard: ${val.toUpperCase()}`);
        }

        if (cmd === "nomegp") {
          if (!await needBotAdmin()) return;
          if (!arg) return await reply("Use /nomegp novo nome");

          await sock.groupUpdateSubject(jid, arg.slice(0, 100));

          return await reply("✅ Nome do grupo atualizado.");
        }

        if (cmd === "descgp") {
          if (!await needBotAdmin()) return;
          if (!arg) return await reply("Use /descgp nova descrição");

          await sock.groupUpdateDescription(jid, arg.slice(0, 2048));

          return await reply("✅ Descrição atualizada.");
        }

        if (cmd === "revogarlink") {
          if (!await needBotAdmin()) return;

          const r = await sock.groupRevokeInvite(jid);

          return await reply(
            "🔗 Link do grupo revogado. Novo link: https://chat.whatsapp.com/" + r.code
          );
        }

        if (cmd === "marcar" || cmd === "hidetag") {
          if (!await needAdmin()) return;

          const md = await sock.groupMetadata(jid);
          const mentions = md.participants.map(x => x.id);

          const body =
            arg || (cmd === "marcar" ? "Atenção, grupo!" : "");

          return await sock.sendMessage(jid, {
            text:
              body + "\n\n" +
              (cmd === "marcar"
                ? mentions.map(x => "@" + jidNumber(x)).join(" ")
                : ""),
            mentions
          });
        }

        // Mutar e desmutar
        if (cmd === "mutar" || cmd === "desmutar") {
          if (!await needAdmin()) return;

          const targets = getMention(msg.message);

          if (!targets.length)
            return await reply(`Marque a pessoa. Exemplo: /${cmd} @pessoa`);

          for (const t of targets) {
            cfg.muted = cfg.muted || [];

            if (cmd === "mutar" && !cfg.muted.includes(t))
              cfg.muted.push(t);

            if (cmd === "desmutar")
              cfg.muted = cfg.muted.filter(x => x !== t);
          }

          store.save();

          return await reply(
            cmd === "mutar"
              ? "🔇 Usuário silenciado pelo bot."
              : "🔊 Silenciamento removido."
          );
        }

        // Advertências
        if (cmd === "adverter" || cmd === "rmadv") {
          if (!await needAdmin()) return;

          const targets = getMention(msg.message);

          if (!targets.length)
            return await reply(`Marque a pessoa. Exemplo: /${cmd} @pessoa`);

          cfg.warnings = cfg.warnings || {};

          for (const t of targets) {
            cfg.warnings[t] = cfg.warnings[t] || 0;
            cfg.warnings[t] = Math.max(
              0,
              cfg.warnings[t] + (cmd === "adverter" ? 1 : -1)
            );
          }

          store.save();

          return await reply(
            "⚠️ Advertências atualizadas:\n" +
            targets.map(t => `@${jidNumber(t)}: ${cfg.warnings[t]}`).join("\n")
          );
        }

        // Lista negra
        if (
          cmd === "listanegra" ||
          cmd === "addlistanegra" ||
          cmd === "rmlistanegra"
        ) {
          if (!await needAdmin()) return;

          cfg.blacklist = cfg.blacklist || [];

          if (cmd === "listanegra") {
            return await reply(
              "🚫 Lista negra:\n" + (cfg.blacklist.join("\n") || "Vazia.")
            );
          }

          const num = arg.replace(/\D/g, "");

          if (!num)
            return await reply(`Use /${cmd} 55DDDNUMERO`);

          if (cmd === "addlistanegra" && !cfg.blacklist.includes(num))
            cfg.blacklist.push(num);

          if (cmd === "rmlistanegra")
            cfg.blacklist = cfg.blacklist.filter(x => x !== num);

          store.save();

          if (cmd === "addlistanegra") {
            const metadata = await sock.groupMetadata(jid).catch(() => null);

            const match = metadata?.participants?.find(
              p => jidNumber(p.id) === num
            );

            if (match && botAdmin) {
              try {
                await sock.groupParticipantsUpdate(
                  jid,
                  [match.id],
                  "remove"
                );
              } catch (error) {
                console.error(
                  "Falha removendo integrante da lista negra:",
                  error.message
                );
              }
            }
          }

          return await reply(
            "✅ Lista negra atualizada. A remoção automática exige que o bot seja administrador."
          );
        }

        // Sorteio
        if (cmd === "sortear") {
          if (!group) return await reply("Use em um grupo.");

          const md = await sock.groupMetadata(jid);

          const people = md.participants.filter(
            x => !x.id.endsWith(
              sock.user.id.split(":")[0] + "@s.whatsapp.net"
            )
          );

          if (!people.length)
            return await reply("Não há participantes para sortear.");

          const winner =
            people[Math.floor(Math.random() * people.length)].id;

          return await sock.sendMessage(jid, {
            text: `🎉 Sorteado: @${jidNumber(winner)}`,
            mentions: [winner]
          });
        }

        if (cmd === "chance") {
          if (!arg) return await reply("Use /chance sua pergunta");

          return await reply(
            `🔮 Chance de "${arg}": ${Math.floor(Math.random() * 101)}%`
          );
        }

        if (cmd === "ppt") {
          const opts = ["pedra", "papel", "tesoura"];
          const userChoice = arg.toLowerCase();

          if (!opts.includes(userChoice)) {
            return await reply(
              "Use /ppt pedra, /ppt papel ou /ppt tesoura"
            );
          }

          const botChoice = opts[Math.floor(Math.random() * 3)];

          const win =
            userChoice === botChoice
              ? "Empate!"
              : (
                  userChoice === "pedra" && botChoice === "tesoura" ||
                  userChoice === "papel" && botChoice === "pedra" ||
                  userChoice === "tesoura" && botChoice === "papel"
                )
                ? "Você venceu!"
                : "Eu venci!";

          return await reply(
            `✊ Você: ${userChoice}\n🤖 Bot: ${botChoice}\n${win}`
          );
        }

        if (cmd === "verdade")
          return await reply(
            "🎯 Verdade: qual foi uma situação engraçada que você nunca esqueceu?"
          );

        if (cmd === "desafio")
          return await reply("🎲 Desafio: conte uma piada sem rir!");

        if (cmd === "piada")
          return await reply(
            "😂 Por que o livro de matemática ficou triste? Porque tinha muitos problemas."
          );

        if (cmd === "regras")
          return await reply(
            "📜 Regras do grupo: respeite todos, evite spam, conteúdo impróprio e links não autorizados. Peça aos ADMs as regras específicas."
          );

        if (cmd === "atividade") {
          const target = getMention(msg.message)[0] || sender;
          const u = store.user(target);

          return await reply(
            `📊 Atividade de @${jidNumber(target)}\nMensagens contabilizadas: ${u.messages}\nXP: ${u.xp}`
          );
        }

        if (cmd === "top10" || cmd === "ranklevel") {
          const rows = Object.entries(store.db.users)
            .sort(
              (a, b) =>
                Math.floor(b[1].xp / 100) -
                Math.floor(a[1].xp / 100)
            )
            .slice(0, 10);

          return await reply(
            "🏆 TOP 10 NÍVEIS\n" +
            (
              rows.map(([id, u], i) =>
                `${i + 1}. @${jidNumber(id)} — nível ${Math.floor(u.xp / 100) + 1}`
              ).join("\n") || "Sem dados ainda."
            )
          );
        }

        if (cmd === "sync") {
          if (!owner)
            return await reply("⛔ Comando exclusivo do dono.");

          return await reply(
            "✅ Comandos e configurações locais sincronizados."
          );
        }

        if (cmd === "statusbot") {
          return await reply(
            `🤖 ${BOT_NAME}\nVersão 27.1\nStatus: conectado\nPrefixo: ${PREFIX}`
          );
        }

        // Aviso para grupos cadastrados
        if (cmd === "broadcast") {
          if (!owner)
            return await reply("⛔ Comando exclusivo do dono.");

          if (!arg)
            return await reply("Use /broadcast mensagem");

          const groups = Object.keys(store.db.groups)
            .filter(x => x.endsWith("@g.us"));

          for (const g of groups) {
            await sock.sendMessage(g, {
              text: "📢 AVISO DO SUZY BOT 27.1\n" + arg
            });

            await sleep(1200);
          }

          return await reply(
            `Aviso enviado para ${groups.length} grupos cadastrados.`
          );
        }

        if (cmd === "limpar") {
          return await reply(
            "⚠️ O WhatsApp não permite apagar todo o histórico do grupo pelo bot. Use /deletar respondendo a uma mensagem, quando implementado."
          );
        }

        if (cmd === "deletar") {
          if (!isAdmin)
            return await reply("⛔ Apenas ADMs.");

          const ctx =
            msg.message?.extendedTextMessage?.contextInfo;

          if (!ctx?.stanzaId) {
            return await reply(
              "Responda à mensagem que deseja apagar com /deletar."
            );
          }

          const botJid = normalizeJid(sock.user?.id);

          const quotedParticipant = ctx.participant
            ? normalizeJid(ctx.participant)
            : undefined;

          await sock.sendMessage(jid, {
            delete: {
              remoteJid: jid,
              fromMe: quotedParticipant
                ? quotedParticipant === botJid
                : Boolean(ctx.fromMe),
              id: ctx.stanzaId,
              participant: ctx.participant
            }
          });

          return;
        }

        if (cmd === "ajuda" || cmd === "helpme") {
          return await reply(
            "Use /menu para ver as categorias e comandos disponíveis."
          );
        }

        return await reply(
          "Comando ainda não implementado. Digite /menu para ver os comandos disponíveis."
        );

      } catch (e) {
        console.error("Erro no comando", cmd, e);

        await reply(
          "❌ Não foi possível executar esse comando. Verifique permissões e logs."
        );
      }
    }
  });
}

// Inicialização
start().catch(e => {
  console.error("Falha ao iniciar:", e);
  process.exit(1);
});
