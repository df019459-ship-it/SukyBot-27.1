require("dotenv").config();

const pino = require("pino");
const yts = require("yt-search");
const { mainMenu, categoryMenu, menus } = require("./catalog");
const store = require("./store");

const PREFIX = process.env.PREFIX || "/";
const OWNER = "5582996813027";
const BOT_NAME = process.env.BOT_NAME || "SUZY BOT 27.1";
const PHONE_NUMBER = String(process.env.PHONE_NUMBER || "").replace(/\D/g, "");
const AUTH_DIR = process.env.AUTH_DIR || "./auth_info";

let activeSocket = null;
let starting = false;
let reconnectTimer = null;
let baileysApi = null;

process.on("uncaughtException", err => {
  console.error("❌ ERRO FATAL:", err?.stack || err);
});
process.on("unhandledRejection", reason => {
  console.error("❌ PROMISE REJEITADA:", reason);
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const isGroup = jid => typeof jid === "string" && jid.endsWith("@g.us");

function jidNumber(value) {
  if (!value) return "";
  if (typeof value === "object") {
    return jidNumber(value.id || value.jid || value.phoneNumber || value.remoteJid);
  }
  const id = String(value);
  if (id.endsWith("@lid")) return "";
  return id.split("@")[0].split(":")[0].replace(/\D/g, "");
}

function jidCandidates(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(jidCandidates);
  if (typeof value === "object") {
    return [
      ...jidCandidates(value.id),
      ...jidCandidates(value.jid),
      ...jidCandidates(value.phoneNumber),
      ...jidCandidates(value.remoteJid),
      ...jidCandidates(value.lid),
      ...jidCandidates(value.participant),
      ...jidCandidates(value.participantAlt)
    ];
  }
  return [String(value)];
}

function normalizeJid(value) {
  if (!value) return "";
  if (typeof value === "object") {
    value = value.id || value.jid || value.phoneNumber || value.remoteJid || value.lid || "";
  }
  return baileysApi?.jidNormalizedUser
    ? baileysApi.jidNormalizedUser(String(value))
    : String(value);
}

function isOwner(value) {
  if (!OWNER) return false;
  return jidCandidates(value).some(id =>
    jidNumber(id).replace(/^\+/, "") === OWNER
  );
}

function sameJid(a, b) {
  if (!a || !b) return false;
  const aa = normalizeJid(a);
  const bb = normalizeJid(b);
  if (aa && bb && aa === bb) return true;
  const na = jidNumber(a);
  const nb = jidNumber(b);
  return Boolean(na && nb && na === nb);
}

function participantIsBot(participant, sock) {
  const participantIds = [
    participant?.id, participant?.jid, participant?.phoneNumber, participant?.lid
  ].filter(Boolean);
  const botIds = [
    sock.user?.id, sock.user?.lid, sock.user?.phoneNumber
  ].filter(Boolean);
  return participantIds.some(pid => botIds.some(botId => sameJid(pid, botId)));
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

function getText(message) {
  const m = unwrapMessage(message);
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    m.templateButtonReplyMessage?.selectedId ||
    ""
  );
}

function getMention(message) {
  return unwrapMessage(message).extendedTextMessage?.contextInfo?.mentionedJid || [];
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function ensureUser(sender) {
  const u = store.user(sender);
  if (typeof u.messages !== "number") u.messages = 0;
  if (typeof u.xp !== "number") u.xp = 0;
  if (typeof u.lastXp !== "number") u.lastXp = 0;
  if (!u.xpByDay || typeof u.xpByDay !== "object") u.xpByDay = {};
  return u;
}

function getSenderIds(msg, group) {
  const key = msg?.key || {};
  const ids = group
    ? [
        key.participant,
        key.participantAlt,
        key.senderPn,
        key.senderLid
      ]
    : [
        key.remoteJid,
        key.remoteJidAlt,
        key.senderPn,
        key.senderLid
      ];

  return [...new Set(ids.filter(Boolean))];
}

async function start() {
  if (starting) return activeSocket;
  starting = true;

  try {
    if (!baileysApi) {
      baileysApi = await import("@whiskeysockets/baileys");
    }

    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      fetchLatestBaileysVersion
    } = baileysApi;

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch (err) {
      console.error("Falha ao consultar versão Baileys:", err.message);
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      browser: [BOT_NAME, "Chrome", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false
    });

    activeSocket = sock;
    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
      if (activeSocket !== sock) return;

      if (connection === "open") {
        console.log(`✅ ${BOT_NAME} conectado.`);
      }

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        console.error("Conexão encerrada. Código:", statusCode);

        activeSocket = null;

        if (statusCode !== DisconnectReason.loggedOut) {
          if (!reconnectTimer) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              start().catch(err => console.error("Erro ao reconectar:", err));
            }, 4000);
          }
        } else {
          console.error("Sessão desconectada. Preserve auth_info; apague-a somente se quiser parear novamente.");
        }
      }
    });

    // O código de pareamento é solicitado enquanto o socket está iniciando.
    // Não se deve esperar connection === "open", pois o aparelho ainda precisa parear.
    if (!state.creds.registered) {
      if (!PHONE_NUMBER || PHONE_NUMBER.length < 12 || PHONE_NUMBER.length > 13) {
        console.error("Configure PHONE_NUMBER com DDI + DDD + número nas variáveis da hospedagem.");
      } else {
        setTimeout(async () => {
          if (activeSocket !== sock || state.creds.registered) return;
          try {
            const pairingCode = await sock.requestPairingCode(PHONE_NUMBER);
            console.log("🔐 CÓDIGO DE PAREAMENTO:", pairingCode);
            console.log("Digite esse código no WhatsApp > Aparelhos conectados > Conectar aparelho > Conectar com número.");
          } catch (err) {
            console.error("Falha ao gerar código de pareamento:", err?.stack || err);
          }
        }, 3000);
      }
    } else {
      console.log("✅ Sessão já registrada.");
    }

    sock.ev.on("group-participants.update", async ev => {
      try {
        const cfg = store.group(ev.id);
        if (ev.action !== "add") return;

        let metadata = null;
        try { metadata = await sock.groupMetadata(ev.id); } catch {}
        const botAdmin = getBotAdmin(metadata, sock);

        for (const participant of ev.participants || []) {
          const number = jidNumber(participant);
          const participantJid = normalizeJid(participant);

          if (number && cfg.blacklist?.includes(number)) {
            if (botAdmin && participantJid) {
              try {
                await sock.groupParticipantsUpdate(ev.id, [participantJid], "remove");
              } catch (err) {
                console.error("Falha ao remover integrante da lista negra:", err.message);
              }
            }
            continue;
          }

          if (cfg.welcome && participantJid) {
            await sock.sendMessage(ev.id, {
              text: `👋 Bem-vindo(a), @${number || "integrante"}!`,
              mentions: [participantJid]
            });
          }
        }
      } catch (err) {
        console.error("Erro em group-participants.update:", err);
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages || []) {
        try {
          if (!msg.message || msg.key.fromMe) continue;

          const jid = msg.key.remoteJid;
          if (!jid || jid === "status@broadcast") continue;

          const group = isGroup(jid);
          const senderIds = getSenderIds(msg, group);
          const sender = senderIds.find(id => isOwner(id)) ||
            senderIds.find(id => jidNumber(id)) ||
            senderIds[0] || jid;
          const text = getText(msg.message).trim();
          const owner = isOwner(senderIds);

          const cfg = group ? store.group(jid) : {};

          const reply = message =>
            sock.sendMessage(jid, { text: String(message) }, { quoted: msg });

          // Moderação automática de integrantes silenciados.
          if (group && cfg.muted?.some(id =>
            senderIds.some(senderId => sameJid(id, senderId))
          ) && !owner) {
            try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
            continue;
          }

          if (group && !owner) {
            const senderNumber = jidNumber(sender);
            if (senderNumber && cfg.blacklist?.includes(senderNumber)) {
              const metadata = await sock.groupMetadata(jid).catch(() => null);
              if (getBotAdmin(metadata, sock)) {
                try {
                  await sock.groupParticipantsUpdate(jid, [sender], "remove");
                } catch {}
              }
              continue;
            }

            const user = ensureUser(sender);
            user.messages += 1;

            if (Date.now() - user.lastXp > 60000) {
              user.xp += 5;
              user.lastXp = Date.now();
              const today = dayKey();
              user.xpByDay[today] = (user.xpByDay[today] || 0) + 5;
            }
            store.save();

            if (cfg.antilink && /https?:\/\/|www\./i.test(text)) {
              await reply("🚫 Links não são permitidos neste grupo.");
              try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
              continue;
            }

            if (cfg.antiflood) {
              const now = Date.now();
              const floodKey = `flood_${jid}_${sender}`;
              global[floodKey] = (global[floodKey] || []).filter(t => now - t < 8000);
              global[floodKey].push(now);
              if (global[floodKey].length >= 6) {
                await reply("⚠️ Evite enviar muitas mensagens seguidas.");
                continue;
              }
            }

            if (cfg.antispam && /(.)\1{14,}/.test(text)) {
              try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
              continue;
            }

            if (cfg.antiporno && /\b(porn[oô]|xxx|nudes?)\b/i.test(text)) {
              try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
              continue;
            }
          }

          if (!text.startsWith(PREFIX)) continue;

          const [rawCommand, ...args] = text.slice(PREFIX.length).trim().split(/\s+/);
          const cmd = (rawCommand || "").toLowerCase();
          const arg = args.join(" ");

          let metadata = null;
          let participants = [];
          if (group) {
            try {
              metadata = await sock.groupMetadata(jid);
              participants = metadata.participants || [];
            } catch (err) {
              console.error("Não foi possível obter administradores:", err.message);
            }
          }

          const senderIsAdmin = owner || participants.some(p =>
            p.admin && [
              p.id, p.jid, p.phoneNumber
            ].filter(Boolean).some(pid =>
              senderIds.some(sid => sameJid(pid, sid))
            )
          );

          const botAdmin = group && getBotAdmin({ participants }, sock);

          const needAdmin = async () => {
            if (!group) {
              await reply("Este comando só funciona em grupos.");
              return false;
            }
            if (!senderIsAdmin) {
              await reply("⛔ Apenas administradores ou o dono do bot podem usar este comando.");
              return false;
            }
            return true;
          };

          const needBotAdmin = async () => {
            if (!(await needAdmin())) return false;
            if (!botAdmin) {
              await reply("⚠️ Primeiro torne o bot administrador do grupo.");
              return false;
            }
            return true;
          };

          // MENU E COMANDOS BÁSICOS
          if (cmd === "serdono") {
            console.log("🔎 IDENTIFICAÇÃO DO REMETENTE:", {
              remoteJid: msg.key.remoteJid,
              remoteJidAlt: msg.key.remoteJidAlt,
              participant: msg.key.participant,
              participantAlt: msg.key.participantAlt,
              senderPn: msg.key.senderPn,
              senderLid: msg.key.senderLid,
              senderIds,
              owner
            });
               if (cmd === "menu") {
  await reply(mainMenu());
  continue;
}

if (menus?.[cmd]) {
  await reply(categoryMenu(cmd));
  continue;
}          

// MENU PRINCIPAL
if (cmd === "menu") {
  await reply(mainMenu());
  continue;
}

// MENUS DE CATEGORIAS
if (menus && menus[cmd]) {
  await reply(categoryMenu(cmd));
  continue;
}


// MENUS DE CATEGORIAS
if (menus && menus[cmd]) {
  await reply(categoryMenu(cmd));
  continue;
}

            if (!owner) {
              await reply("⛔ Somente o proprietário principal pode executar este comando.");
              continue;
            }

            store.db.ownerNumber = OWNER;
            store.save();

            await reply(
              "👑 PROPRIETÁRIO RECONHECIDO!\n\n" +
              "✅ Número: " + OWNER + "\n" +
              "✅ SUZY BOT 27.1 reconhece você como dono.\n" +
              "✅ Cadastro salvo com sucesso."
            );
            continue;
          }

          if (cmd === "ping") {
            await reply("🏓 Pong! SUZY BOT 27.1 online.");
            continue;
          }
          if (cmd === "dono") {
            await reply(`👑 Dono: ${OWNER || "Configure OWNER_NUMBER no .env"}`);
            continue;
          }
          if (cmd === "suporte") {
            await reply("🆘 Suporte SUZY BOT 27.1: informe o problema e o nome do grupo ao proprietário.");
            continue;
          }
          if (cmd === "alugar" || cmd === "planos") {
            await reply("💎 Aluguel SUZY BOT 27.1\nPlanos e valores: consulte o proprietário. Nenhuma cobrança é processada automaticamente.");
            continue;
          }

          // GEMINI
          if (cmd === "ia" || cmd === "gemini") {
            if (!arg) {
              await reply("🤖 Use: /ia sua pergunta\nExemplo: /ia explique como funciona o XP");
              continue;
            }
            const apiKey = process.env.GEMINI_API_KEY;
            if (!apiKey) {
              await reply("⚠️ Gemini não configurado. Adicione GEMINI_API_KEY nas variáveis da hospedagem.");
              continue;
            }
            try {
              const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
              const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
              const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                body: JSON.stringify({
                  systemInstruction: {
                    parts: [{ text: "Você é a assistente do SUZY BOT 27.1. Responda em português brasileiro, de forma útil, clara e segura. Não afirme executar ações no WhatsApp; apenas explique como fazer." }]
                  },
                  contents: [{ role: "user", parts: [{ text: arg }] }],
                  generationConfig: { temperature: 0.7, maxOutputTokens: 900 }
                }),
                signal: AbortSignal.timeout(30000)
              });
              const data = await response.json();
              if (!response.ok) {
                console.error("Gemini API:", response.status, JSON.stringify(data).slice(0, 1200));
                await reply("❌ Não consegui consultar o Gemini. Verifique a chave, o modelo e a cota da API.");
                continue;
              }
              const answer = (data.candidates?.[0]?.content?.parts || [])
                .map(part => part.text || "").join("\n").trim();
              await reply(answer || "O Gemini não retornou texto. Tente reformular.");
            } catch (err) {
              console.error("Erro Gemini:", err.message);
              await reply("❌ Falha ao conectar ao Gemini. Tente novamente.");
            }
            continue;
          }

          // PESQUISA DE MÚSICAS (retorna links, não baixa áudio)
          if (cmd === "play") {
            if (!arg) {
              await reply("🎵 Use: /play nome da música ou artista");
              continue;
            }
            try {
              const result = await yts(arg);
              const videos = (result.videos || []).slice(0, 5);
              if (!videos.length) {
                await reply("Não encontrei resultados. Tente outro nome.");
                continue;
              }
              await reply("🎵 RESULTADOS PARA: " + arg + "\n\n" +
                videos.map((v, i) =>
                  `${i + 1}. ${v.title}\nCanal: ${v.author?.name || "—"}\nDuração: ${v.timestamp || "—"}\n${v.url}`
                ).join("\n\n") +
                "\n\nUse fontes oficiais/autorizadas para ouvir ou baixar.");
            } catch (err) {
              console.error("Erro na pesquisa:", err.message);
              await reply("❌ Não foi possível pesquisar agora.");
            }
            continue;
          }

          // PROTEÇÕES E BOAS-VINDAS
          if (["antilink", "antispam", "antiflood", "antiporno"].includes(cmd)) {
            if (!(await needAdmin())) continue;
            const value = args[0]?.toLowerCase();
            if (!["on", "off"].includes(value)) {
              await reply(`Use /${cmd} on ou /${cmd} off`);
              continue;
            }
            cfg[cmd] = value === "on";
            store.save();
            await reply(`✅ ${cmd}: ${value.toUpperCase()}`);
            continue;
          }

          if (cmd === "welcome" || cmd === "boasvindas") {
            if (!(await needAdmin())) continue;
            const value = args[0]?.toLowerCase();
            if (!["on", "off"].includes(value)) {
              await reply(`Use /${cmd} on ou /${cmd} off`);
              continue;
            }
            cfg.welcome = value === "on";
            store.save();
            await reply(`👋 Boas-vindas: ${value.toUpperCase()}`);
            continue;
          }

          if (cmd === "antilinkhard") {
            if (!(await needAdmin())) continue;
            const value = args[0]?.toLowerCase();
            if (!["on", "off"].includes(value)) {
              await reply("Use /antilinkhard on ou /antilinkhard off");
              continue;
            }
            cfg.antilinkhard = value === "on";
            cfg.antilink = value === "on";
            store.save();
            await reply(`✅ antilinkhard: ${value.toUpperCase()}`);
            continue;
          }

          if (cmd === "antivizu") {
            if (!(await needAdmin())) continue;
            await reply("⚠️ Este recurso não é suportado de forma confiável pela API do WhatsApp/Baileys. Nenhuma configuração foi alterada.");
            continue;
          }

          // XP, PERFIL E RANKINGS
          if (["xp", "level", "perfil"].includes(cmd)) {
            const user = ensureUser(sender);
            await reply(`🏆 PERFIL\nXP: ${user.xp}\nNível: ${Math.floor(user.xp / 100) + 1}\nMensagens: ${user.messages}`);
            continue;
          }

          if (["rankdia", "ranksemanal", "rankmensal", "rank", "rankxp"].includes(cmd)) {
            const days = cmd === "rankdia" ? 1 : cmd === "ranksemanal" ? 7 : cmd === "rankmensal" ? 30 : 0;
            const today = new Date();
            const rows = Object.entries(store.db.users || {}).map(([id, user]) => {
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
            }).filter(([, xp]) => xp > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
            const label = days ? `ÚLTIMOS ${days} ${days === 1 ? "DIA" : "DIAS"}` : "GERAL";
            await reply(`🏆 RANKING ${label}\n` +
              (rows.map(([id, xp], i) => `${i + 1}. @${jidNumber(id) || id} — ${xp} XP`).join("\n") || "Ainda não há dados."));
            continue;
          }

          if (cmd === "top10" || cmd === "ranklevel") {
            const rows = Object.entries(store.db.users || {})
              .sort((a, b) => (Number(b[1].xp) || 0) - (Number(a[1].xp) || 0))
              .slice(0, 10);
            await reply("🏆 TOP 10 NÍVEIS\n" +
              (rows.map(([id, user], i) =>
                `${i + 1}. @${jidNumber(id) || id} — nível ${Math.floor((Number(user.xp) || 0) / 100) + 1}`
              ).join("\n") || "Sem dados ainda."));
            continue;
          }

          if (cmd === "atividade") {
            const target = getMention(msg.message)[0] || sender;
            const user = ensureUser(target);
            await reply(`📊 Atividade de @${jidNumber(target)}\nMensagens: ${user.messages}\nXP: ${user.xp}`);
            continue;
          }

          // ADMINISTRAÇÃO DE GRUPO
          if (cmd === "abrirgp" || cmd === "fechargp") {
            if (!(await needBotAdmin())) continue;
            await sock.groupSettingUpdate(jid, cmd === "abrirgp" ? "not_announcement" : "announcement");
            await reply(cmd === "abrirgp" ? "🔓 Grupo aberto." : "🔒 Somente administradores podem enviar mensagens.");
            continue;
          }

          if (["ban", "promover", "rebaixar"].includes(cmd)) {
            if (!(await needBotAdmin())) continue;
            const targets = getMention(msg.message);
            if (!targets.length) {
              await reply(`Marque a pessoa. Exemplo: /${cmd} @pessoa`);
              continue;
            }
            const action = cmd === "ban" ? "remove" : cmd === "promover" ? "promote" : "demote";
            await sock.groupParticipantsUpdate(jid, targets, action);
            await reply("✅ Solicitação de administração concluída.");
            continue;
          }

          if (cmd === "add") {
            if (!(await needBotAdmin())) continue;
            const number = arg.replace(/\D/g, "");
            if (number.length < 10) {
              await reply("Use /add 55DDDNUMERO");
              continue;
            }
            await sock.groupParticipantsUpdate(jid, [`${number}@s.whatsapp.net`], "add");
            await reply("✅ Solicitação de convite enviada.");
            continue;
          }

          if (cmd === "nomegp") {
            if (!(await needBotAdmin())) continue;
            if (!arg) {
              await reply("Use /nomegp novo nome");
              continue;
            }
            await sock.groupUpdateSubject(jid, arg.slice(0, 100));
            await reply("✅ Nome do grupo atualizado.");
            continue;
          }

          if (cmd === "descgp") {
            if (!(await needBotAdmin())) continue;
            if (!arg) {
              await reply("Use /descgp nova descrição");
              continue;
            }
            await sock.groupUpdateDescription(jid, arg.slice(0, 2048));
            await reply("✅ Descrição atualizada.");
            continue;
          }

          if (cmd === "revogarlink") {
            if (!(await needBotAdmin())) continue;
            const result = await sock.groupRevokeInvite(jid);
            await reply("🔗 Link do grupo revogado. Novo link: https://chat.whatsapp.com/" + result.code);
            continue;
          }

          if (cmd === "marcar" || cmd === "hidetag") {
            if (!(await needAdmin())) continue;
            const mentions = participants.map(p => p.id).filter(Boolean);
            const body = arg || (cmd === "marcar" ? "Atenção, grupo!" : "");
            await sock.sendMessage(jid, {
              text: body + (cmd === "marcar" ? "\n\n" + mentions.map(id => "@" + jidNumber(id)).join(" ") : ""),
              mentions
            });
            continue;
          }

          if (cmd === "mutar" || cmd === "desmutar") {
            if (!(await needAdmin())) continue;
            const targets = getMention(msg.message);
            if (!targets.length) {
              await reply(`Marque a pessoa. Exemplo: /${cmd} @pessoa`);
              continue;
            }
            cfg.muted = cfg.muted || [];
            for (const target of targets) {
              if (cmd === "mutar" && !cfg.muted.some(id => sameJid(id, target))) cfg.muted.push(target);
              if (cmd === "desmutar") cfg.muted = cfg.muted.filter(id => !sameJid(id, target));
            }
            store.save();
            await reply(cmd === "mutar" ? "🔇 Usuário silenciado pelo bot." : "🔊 Silenciamento removido.");
            continue;
          }

          if (cmd === "adverter" || cmd === "rmadv") {
            if (!(await needAdmin())) continue;
            const targets = getMention(msg.message);
            if (!targets.length) {
              await reply(`Marque a pessoa. Exemplo: /${cmd} @pessoa`);
              continue;
            }
            cfg.warnings = cfg.warnings || {};
            for (const target of targets) {
              cfg.warnings[target] = Math.max(0, (cfg.warnings[target] || 0) + (cmd === "adverter" ? 1 : -1));
            }
            store.save();
            await reply("⚠️ Advertências atualizadas:\n" +
              targets.map(target => `@${jidNumber(target)}: ${cfg.warnings[target]}`).join("\n"));
            continue;
          }

          if (["listanegra", "addlistanegra", "rmlistanegra"].includes(cmd)) {
            if (!(await needAdmin())) continue;
            cfg.blacklist = cfg.blacklist || [];

            if (cmd === "listanegra") {
              await reply("🚫 Lista negra:\n" + (cfg.blacklist.join("\n") || "Vazia."));
              continue;
            }

            const number = arg.replace(/\D/g, "");
            if (number.length < 10) {
              await reply(`Use /${cmd} 55DDDNUMERO`);
              continue;
            }

            if (cmd === "addlistanegra" && !cfg.blacklist.includes(number)) {
              cfg.blacklist.push(number);
            } else if (cmd === "rmlistanegra") {
              cfg.blacklist = cfg.blacklist.filter(item => item !== number);
            }
            store.save();

            if (cmd === "addlistanegra") {
              const match = participants.find(p => jidNumber(p.id || p.phoneNumber) === number);
              if (match && botAdmin) {
                try {
                  await sock.groupParticipantsUpdate(jid, [match.id], "remove");
                } catch (err) {
                  console.error("Falha ao remover da lista negra:", err.message);
                }
              }
            }
            await reply("✅ Lista negra atualizada. A remoção automática exige que o bot seja administrador.");
            continue;
          }

          // DIVERSÃO
          if (cmd === "sortear") {
            if (!group) {
              await reply("Use em um grupo.");
              continue;
            }
            const people = participants.filter(p => !participantIsBot(p, sock));
            if (!people.length) {
              await reply("Não há participantes para sortear.");
              continue;
            }
            const winner = people[Math.floor(Math.random() * people.length)].id;
            await sock.sendMessage(jid, { text: `🎉 Sorteado: @${jidNumber(winner)}`, mentions: [winner] });
            continue;
          }

          if (cmd === "chance") {
            if (!arg) {
              await reply("Use /chance sua pergunta");
              continue;
            }
            await reply(`🔮 Chance de "${arg}": ${Math.floor(Math.random() * 101)}%`);
            continue;
          }

          if (cmd === "ppt") {
            const options = ["pedra", "papel", "tesoura"];
            const choice = arg.toLowerCase();
            if (!options.includes(choice)) {
              await reply("Use /ppt pedra, /ppt papel ou /ppt tesoura");
              continue;
            }
            const botChoice = options[Math.floor(Math.random() * options.length)];
            const result = choice === botChoice ? "Empate!" :
              ((choice === "pedra" && botChoice === "tesoura") ||
               (choice === "papel" && botChoice === "pedra") ||
               (choice === "tesoura" && botChoice === "papel"))
                ? "Você venceu!" : "Eu venci!";
            await reply(`✊ Você: ${choice}\n🤖 Bot: ${botChoice}\n${result}`);
            continue;
          }

          if (cmd === "verdade") {
            await reply("🎯 Verdade: qual foi uma situação engraçada que você nunca esqueceu?");
            continue;
          }
          if (cmd === "desafio") {
            await reply("🎲 Desafio: conte uma piada sem rir!");
            continue;
          }
          if (cmd === "piada") {
            await reply("😂 Por que o livro de matemática ficou triste? Porque tinha muitos problemas.");
            continue;
          }
          if (cmd === "regras") {
            await reply("📜 Regras do grupo: respeite todos, evite spam, conteúdo impróprio e links não autorizados. Peça aos ADMs as regras específicas.");
            continue;
          }

          // DONO E STATUS
          if (cmd === "sync") {
            if (!owner) {
              await reply("⛔ Comando exclusivo do dono.");
              continue;
            }
            await reply("✅ Comandos e configurações locais sincronizados.");
            continue;
          }

          if (cmd === "statusbot") {
            await reply(`🤖 ${BOT_NAME}\nVersão 27.1\nStatus: conectado\nPrefixo: ${PREFIX}`);
            continue;
          }

          if (cmd === "broadcast") {
            if (!owner) {
              await reply("⛔ Comando exclusivo do dono.");
              continue;
            }
            if (!arg) {
              await reply("Use /broadcast mensagem");
              continue;
            }
            const groups = Object.keys(store.db.groups || {}).filter(id => id.endsWith("@g.us"));
            let sent = 0;
            for (const groupJid of groups) {
              try {
                await sock.sendMessage(groupJid, { text: "📢 AVISO DO SUZY BOT 27.1\n" + arg });
                sent++;
              } catch (err) {
                console.error("Falha no broadcast para", groupJid, err.message);
              }
              await sleep(1200);
            }
            await reply(`Aviso enviado para ${sent} de ${groups.length} grupos cadastrados.`);
            continue;
          }

          if (cmd === "limpar") {
            await reply("⚠️ O WhatsApp não permite apagar todo o histórico do grupo pelo bot. Para apagar uma mensagem específica, responda a ela com /deletar.");
            continue;
          }

          if (cmd === "deletar") {
            if (!senderIsAdmin) {
              await reply("⛔ Apenas administradores ou o dono do bot.");
              continue;
            }
            const context = unwrapMessage(msg.message).extendedTextMessage?.contextInfo;
            if (!context?.stanzaId) {
              await reply("Responda à mensagem que deseja apagar com /deletar.");
              continue;
            }
            const quotedParticipant = context.participant ? normalizeJid(context.participant) : undefined;
            await sock.sendMessage(jid, {
              delete: {
                remoteJid: jid,
                fromMe: quotedParticipant
                  ? sameJid(quotedParticipant, sock.user?.id)
                  : Boolean(context.fromMe),
                id: context.stanzaId,
                participant: context.participant
              }
            });
            continue;
          }

          if (cmd === "helpme") {
            await reply("Use /menu para ver as categorias e comandos disponíveis.");
            continue;
          }

          await reply("Comando ainda não implementado. Digite /menu para ver os comandos disponíveis.");
        } catch (err) {
          console.error("Erro ao processar mensagem/comando:", err?.stack || err);
          try {
            await sock.sendMessage(msg.key.remoteJid, {
              text: "❌ Não foi possível executar esse comando. Verifique permissões e logs."
            }, { quoted: msg });
          } catch {}
        }
      }
    });

    return sock;
  } finally {
    starting = false;
  }
}

start().catch(err => {
  console.error("Falha ao iniciar:", err?.stack || err);
  process.exitCode = 1;
});
