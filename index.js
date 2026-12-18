require("dotenv").config();
const fs = require("fs");
const path = require("path");
const pino = require("pino");
const yts = require("yt-search");
const QRCode = require("qrcode");
const sharp = require("sharp");
const { mainMenu, categoryMenu, menus } = require("./catalog");
const store = require("./store");

let PREFIX = process.env.PREFIX || "/";
const OWNER = String(
  process.env.OWNER_NUMBER || "5582996813027"
).replace(/\D/g, "");
const BOT_NAME = process.env.BOT_NAME || "SUZY BOT 27.1";
const PHONE_NUMBER = String(process.env.PHONE_NUMBER || "").replace(/\D/g, "");
const AUTH_DIR = process.env.AUTH_DIR || "./auth_info";
let baileys, activeSocket = null, starting = false, reconnectTimer = null;
const logs = [];
const flood = new Map();

function log(...args) {
  const line = new Date().toISOString() + " " + args.map(x => String(x)).join(" ");
  logs.push(line); if (logs.length > 150) logs.shift();
  console.log(...args);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isGroup = jid => typeof jid === "string" && jid.endsWith("@g.us");
const digits = v => String(v || "").split("@")[0].split(":")[0].replace(/\D/g, "");
const candidates = v => !v ? [] : Array.isArray(v) ? v.flatMap(candidates) :
  typeof v === "object" ? ["id","jid","phoneNumber","remoteJid","lid","participant","participantAlt"].flatMap(k => candidates(v[k])) : [String(v)];
const isOwner = v => Boolean(OWNER && candidates(v).some(x => digits(x) === OWNER));
const norm = v => baileys?.jidNormalizedUser ? baileys.jidNormalizedUser(String(v || "")) : String(v || "");
const same = (a,b) => norm(a) === norm(b) || (digits(a) && digits(a) === digits(b));
function unwrap(m) {
  let x=m; while (x) { const n=x.ephemeralMessage?.message||x.viewOnceMessage?.message||x.viewOnceMessageV2?.message||x.documentWithCaptionMessage?.message; if(!n)break; x=n; } return x||{};
}
function getText(m) {
  const x=unwrap(m);
  return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption ||
    x.videoMessage?.caption || x.documentMessage?.caption ||
    x.buttonsResponseMessage?.selectedButtonId || x.listResponseMessage?.singleSelectReply?.selectedRowId || "";
}
function mentions(m) { return unwrap(m).extendedTextMessage?.contextInfo?.mentionedJid || []; }
function quoted(m) { return unwrap(m).extendedTextMessage?.contextInfo?.quotedMessage || null; }
function quotedKey(msg) {
  const c=unwrap(msg.message).extendedTextMessage?.contextInfo;
  if (!c?.stanzaId) return null;
  return { remoteJid:msg.key.remoteJid, fromMe:Boolean(c.fromMe), id:c.stanzaId, participant:c.participant };
}
function ensureUser(id) { return store.user(id); }
function adminOf(participants, ids) {
  return participants.some(p => p.admin && [p.id,p.jid,p.phoneNumber].filter(Boolean).some(a => ids.some(b=>same(a,b))));
}
function botAdmin(participants, sock) {
  return participants.some(p=>p.admin && [p.id,p.jid,p.phoneNumber].some(a=>same(a,sock.user?.id)));
}
async function getMediaBuffer(sock, msg) {
  const m=quoted(msg) || msg.message;
  const fake = { key: msg.key, message: m };
  return baileys.downloadMediaMessage(fake, "buffer", {}, { logger:pino({level:"silent"}), reuploadRequest:sock.updateMediaMessage });
}
function random(arr) { return arr[Math.floor(Math.random()*arr.length)]; }
function helpReply(prefix) { return `Use ${prefix}menu para ver os comandos.`; }

async function start() {
  if (starting) return activeSocket;
  starting=true;
  try {
    if (!baileys) baileys=await import("@whiskeysockets/baileys");
    const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion }=baileys;
    const { state, saveCreds }=await useMultiFileAuthState(AUTH_DIR);
    let version; try { ({version}=await fetchLatestBaileysVersion()); } catch(e){ log("Versão Baileys indisponível:",e.message); }
    const sock=makeWASocket({ ...(version?{version}:{}), auth:state, logger:pino({level:"silent"}),
      printQRInTerminal:false, browser:[BOT_NAME,"Chrome","1.0.0"], markOnlineOnConnect:false, syncFullHistory:false });
    activeSocket=sock;
    sock.ev.on("creds.update",saveCreds);
    sock.ev.on("connection.update",({connection,lastDisconnect})=>{
      if(activeSocket!==sock)return;
      if(connection==="open")log("✅",BOT_NAME,"conectado.");
      if(connection==="close"){
        const code=lastDisconnect?.error?.output?.statusCode;
        log("Conexão encerrada. Código:",code); activeSocket=null;
        if(code!==DisconnectReason.loggedOut && !reconnectTimer) reconnectTimer=setTimeout(()=>{reconnectTimer=null;start().catch(e=>log("Reconexão:",e.message));},5000);
      }
    });
    if(!state.creds.registered && PHONE_NUMBER){
      setTimeout(async()=>{ if(activeSocket!==sock||state.creds.registered)return;
        try { log("CÓDIGO DE PAREAMENTO:",await sock.requestPairingCode(PHONE_NUMBER)); }
        catch(e){log("Falha no pareamento:",e.message);}
      },3000);
    } else if(state.creds.registered) log("Sessão já registrada.");

    sock.ev.on("group-participants.update",async ev=>{
      try {
        const cfg=store.group(ev.id); if(ev.action!=="add")return;
        const meta=await sock.groupMetadata(ev.id).catch(()=>null);
        for(const p of ev.participants||[]){
          const n=digits(p), jid=typeof p==="string"?p:p.id;
          if(n&&cfg.blacklist.includes(n)){ if(botAdmin(meta?.participants||[],sock)) await sock.groupParticipantsUpdate(ev.id,[jid],"remove").catch(()=>{}); continue; }
          if(cfg.welcome) await sock.sendMessage(ev.id,{text:`👋 Bem-vindo(a), @${n||"integrante"}!`,mentions:[jid]});
        }
      } catch(e){log("Boas-vindas:",e.message);}
    });

    sock.ev.on("messages.upsert",async({messages,type})=>{
      if(type!=="notify")return;
      for(const msg of messages||[]){
        try{
          if(!msg.message||msg.key.fromMe)continue;
          const jid=msg.key.remoteJid; if(!jid||jid==="status@broadcast")continue;
          const group=isGroup(jid), ids=group?[msg.key.participant,msg.key.participantAlt,msg.key.senderPn,msg.key.senderLid].filter(Boolean):[jid,msg.key.remoteJidAlt].filter(Boolean);
          const sender=ids.find(x=>isOwner(x))||ids.find(x=>digits(x))||jid, owner=isOwner(ids);
          const text=getText(msg.message).trim(), cfg=group?store.group(jid):{};
          const reply=t=>sock.sendMessage(jid,{text:String(t)},{quoted:msg});
          let meta=null, parts=[];
          if(group){meta=await sock.groupMetadata(jid).catch(()=>null);parts=meta?.participants||[];}
          const isAdmin=owner||adminOf(parts,ids), isBotAdmin=group&&botAdmin(parts,sock);
          const needGroup=async()=>{if(!group){await reply("Este comando só funciona em grupos.");return false;}return true;};
          const needAdmin=async()=>{if(!(await needGroup()))return false;if(!isAdmin){await reply("⛔ Apenas administradores ou o dono podem usar.");return false;}return true;};
          const needBotAdmin=async()=>{if(!(await needAdmin()))return false;if(!isBotAdmin){await reply("⚠️ Torne o bot administrador primeiro.");return false;}return true;};

          if(group&&!owner){
            if(cfg.muted.some(x=>ids.some(y=>same(x,y)))){await sock.sendMessage(jid,{delete:msg.key}).catch(()=>{});continue;}
            const num=digits(sender); if(num&&cfg.blacklist.includes(num)){if(isBotAdmin)await sock.groupParticipantsUpdate(jid,[sender],"remove").catch(()=>{});continue;}
            const u=ensureUser(sender);u.messages++;
            if(Date.now()-u.lastXp>60000){u.xp+=5;u.lastXp=Date.now();const d=new Date().toISOString().slice(0,10);u.xpByDay[d]=(u.xpByDay[d]||0)+5;}
            store.save();
            if((cfg.antilink||cfg.antilinkhard)&&/(https?:\/\/|www\.|chat\.whatsapp\.com\/)/i.test(text)){await reply("🚫 Links não são permitidos.");await sock.sendMessage(jid,{delete:msg.key}).catch(()=>{});continue;}
            if(cfg.antispam&&/(.)\1{14,}/.test(text)){await sock.sendMessage(jid,{delete:msg.key}).catch(()=>{});continue;}
            if(cfg.antiporno&&/\b(porn[oô]|xxx|nudes?)\b/i.test(text)){await sock.sendMessage(jid,{delete:msg.key}).catch(()=>{});continue;}
            if(cfg.antiflood){const key=jid+":"+sender,now=Date.now(),a=(flood.get(key)||[]).filter(t=>now-t<8000);a.push(now);flood.set(key,a);if(a.length>=6){await reply("⚠️ Evite enviar muitas mensagens seguidas.");continue;}}
          }
          if(!text.startsWith(PREFIX))continue;
          const [raw,...args]=text.slice(PREFIX.length).trim().split(/\s+/), cmd=(raw||"").toLowerCase(), arg=args.join(" ");
          if(!cmd)continue;
          if(cmd==="menu"||cmd==="help"||cmd==="ajuda"){await reply(mainMenu(PREFIX));continue;}
          if(menus[cmd]){await reply(categoryMenu(cmd,PREFIX));continue;}
          if(cmd==="ping"){await reply("🏓 Pong! Bot online.");continue;}
          if(cmd==="dono"){await reply("👑 Dono: "+(OWNER||"configure OWNER_NUMBER"));continue;}
          if(cmd==="suporte"||cmd==="helpme"){await reply("🆘 Informe o problema ao proprietário. "+helpReply(PREFIX));continue;}
          if(cmd==="statusbot"){await reply(`${BOT_NAME}\nVersão 27.1\nStatus: conectado\nPrefixo: ${PREFIX}`);continue;}
          if(cmd==="sync"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}store.save();await reply("✅ Banco de dados salvo.");continue;}
          if(cmd==="reiniciar"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}await reply("♻️ Reiniciando o bot...");setTimeout(()=>process.exit(0),1200);continue;}
          if(cmd==="setprefix"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}if(!arg||arg.length>3){await reply("Use /setprefix símbolo (até 3 caracteres).");continue;}PREFIX=arg;store.db.settings.prefix=arg;store.save();await reply("✅ Prefixo alterado para: "+PREFIX);continue;}
          if(cmd==="logs"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}await reply(logs.slice(-15).join("\n")||"Sem logs.");continue;}
          if(cmd==="ajudadono"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}await reply("Dono: /reiniciar /sync /addpremium número /delpremium número /listpremium /broadcast texto /backup /setprefix símbolo /logs");continue;}
          if(cmd==="addpremium"||cmd==="delpremium"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}const n=arg.replace(/\D/g,"");if(n.length<10){await reply(`Use ${PREFIX}${cmd} 55DDDNUMERO`);continue;}store.db.premium[n]=cmd==="addpremium"?{since:Date.now()}:undefined;if(cmd==="delpremium")delete store.db.premium[n];store.save();await reply("✅ Lista premium atualizada.");continue;}
          if(cmd==="listpremium"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}await reply("💎 PREMIUM:\n"+(Object.keys(store.db.premium).join("\n")||"Vazia."));continue;}
          if(cmd==="backup"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}const file=path.join(__dirname,"backup-data-"+Date.now()+".json");fs.writeFileSync(file,JSON.stringify(store.db,null,2));await sock.sendMessage(jid,{document:fs.readFileSync(file),mimetype:"application/json",fileName:path.basename(file)});fs.unlinkSync(file);continue;}
          if(cmd==="broadcast"){if(!owner){await reply("⛔ Exclusivo do dono.");continue;}if(!arg){await reply("Use /broadcast mensagem");continue;}const ids=Object.keys(store.db.groups);let sent=0;for(const id of ids){if(!isGroup(id))continue;try{await sock.sendMessage(id,{text:"📢 AVISO\n"+arg});sent++;}catch{}await sleep(1000);}await reply(`Aviso enviado para ${sent} de ${ids.length} grupos cadastrados.`);continue;}

          if(["antilink","antilinkhard","antispam","antiflood","antiporno","welcome","boasvindas"].includes(cmd)){
            if(!(await needAdmin()))continue;const v=args[0]?.toLowerCase();if(!["on","off"].includes(v)){await reply(`Use ${PREFIX}${cmd} on ou off`);continue;}
            const key=cmd==="boasvindas"?"welcome":cmd;cfg[key]=v==="on";if(key==="antilinkhard")cfg.antilink=v==="on";store.save();await reply(`✅ ${key}: ${v.toUpperCase()}`);continue;
          }
          if(cmd==="abrirgp"||cmd==="fechargp"){if(!(await needBotAdmin()))continue;await sock.groupSettingUpdate(jid,cmd==="abrirgp"?"not_announcement":"announcement");await reply(cmd==="abrirgp"?"🔓 Grupo aberto.":"🔒 Grupo fechado.");continue;}
          if(["ban","promover","rebaixar","mutar","desmutar","adverter","rmadv"].includes(cmd)){
            if(!(await needAdmin()))continue;const targets=mentions(msg.message);if(!targets.length){await reply(`Marque alguém: ${PREFIX}${cmd} @pessoa`);continue;}
            if(["ban","promover","rebaixar"].includes(cmd)){if(!(await needBotAdmin()))continue;const act=cmd==="ban"?"remove":cmd==="promover"?"promote":"demote";await sock.groupParticipantsUpdate(jid,targets,act);await reply("✅ Solicitação enviada.");continue;}
            if(cmd==="mutar"||cmd==="desmutar"){cfg.muted=cfg.muted||[];for(const t of targets){if(cmd==="mutar"&&!cfg.muted.some(x=>same(x,t)))cfg.muted.push(t);if(cmd==="desmutar")cfg.muted=cfg.muted.filter(x=>!same(x,t));}store.save();await reply("✅ Silenciamento atualizado.");continue;}
            cfg.warnings=cfg.warnings||{};for(const t of targets)cfg.warnings[t]=Math.max(0,(cfg.warnings[t]||0)+(cmd==="adverter"?1:-1));store.save();await reply("⚠️ Advertências atualizadas.");continue;
          }
          if(cmd==="add"){if(!(await needBotAdmin()))continue;const n=arg.replace(/\D/g,"");if(n.length<10){await reply(`Use ${PREFIX}add 55DDDNUMERO`);continue;}await sock.groupParticipantsUpdate(jid,[n+"@s.whatsapp.net"],"add");await reply("✅ Convite solicitado.");continue;}
          if(["nomegp","descgp","revogarlink","marcar","hidetag","deletar"].includes(cmd)){
            if(!(await needAdmin()))continue;
            if(cmd==="nomegp"){if(!(await needBotAdmin()))continue;await sock.groupUpdateSubject(jid,arg.slice(0,100));await reply("✅ Nome atualizado.");continue;}
            if(cmd==="descgp"){if(!(await needBotAdmin()))continue;await sock.groupUpdateDescription(jid,arg.slice(0,2048));await reply("✅ Descrição atualizada.");continue;}
            if(cmd==="revogarlink"){if(!(await needBotAdmin()))continue;const r=await sock.groupRevokeInvite(jid);await reply("🔗 Novo link: https://chat.whatsapp.com/"+r.code);continue;}
            if(cmd==="marcar"||cmd==="hidetag"){const ms=parts.map(p=>p.id).filter(Boolean);await sock.sendMessage(jid,{text:(arg||"Atenção, grupo!")+(cmd==="marcar"?"\n"+ms.map(x=>"@"+digits(x)).join(" "):""),mentions:ms});continue;}
            const key=quotedKey(msg);if(!key){await reply("Responda à mensagem com /deletar.");continue;}if(!(await needBotAdmin()))continue;await sock.sendMessage(jid,{delete:key});continue;
          }
          if(["listanegra","addlistanegra","rmlistanegra"].includes(cmd)){if(!(await needAdmin()))continue;cfg.blacklist=cfg.blacklist||[];if(cmd==="listanegra"){await reply("🚫 Lista negra:\n"+(cfg.blacklist.join("\n")||"Vazia."));continue;}const n=arg.replace(/\D/g,"");if(n.length<10){await reply(`Use ${PREFIX}${cmd} 55DDDNUMERO`);continue;}if(cmd==="addlistanegra"&&!cfg.blacklist.includes(n))cfg.blacklist.push(n);if(cmd==="rmlistanegra")cfg.blacklist=cfg.blacklist.filter(x=>x!==n);store.save();await reply("✅ Lista negra atualizada.");continue;}
          if(["xp","level","perfil"].includes(cmd)){const u=ensureUser(sender);await reply(`🏆 PERFIL\nXP: ${u.xp}\nNível: ${Math.floor(u.xp/100)+1}\nMensagens: ${u.messages}`);continue;}
          if(["rank","rankxp","top10","ranklevel","rankdia","ranksemanal","rankmensal"].includes(cmd)){
            const days=cmd==="rankdia"?1:cmd==="ranksemanal"?7:cmd==="rankmensal"?30:0, now=new Date();
            const rows=Object.entries(store.db.users).map(([id,u])=>{let xp=Number(u.xp)||0;if(days){xp=0;for(let i=0;i<days;i++){const d=new Date(now);d.setUTCDate(d.getUTCDate()-i);xp+=Number(u.xpByDay?.[d.toISOString().slice(0,10)])||0;}}return[id,xp];}).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]).slice(0,10);
            await reply("🏆 RANKING\n"+(rows.map(([id,x],i)=>`${i+1}. @${digits(id)} — ${x} XP`).join("\n")||"Sem dados."));continue;
          }
          if(cmd==="atividade"){const t=mentions(msg.message)[0]||sender,u=ensureUser(t);await reply(`📊 Atividade\nMensagens: ${u.messages}\nXP: ${u.xp}`);continue;}
          if(cmd==="sortear"||cmd==="casal"){if(!(await needGroup()))continue;const people=parts.filter(p=>p.id&&!same(p.id,sock.user?.id));if(people.length<(cmd==="casal"?2:1)){await reply("Participantes insuficientes.");continue;}if(cmd==="sortear"){const w=random(people);await sock.sendMessage(jid,{text:`🎉 Sorteado: @${digits(w.id)}`,mentions:[w.id]});}else{const a=random(people),b=random(people.filter(p=>p.id!==a.id));await sock.sendMessage(jid,{text:`💘 Casal do dia: @${digits(a.id)} ❤️ @${digits(b.id)}`,mentions:[a.id,b.id]});}continue;}
          if(cmd==="duelo"){const t=mentions(msg.message)[0];if(!t){await reply(`Use ${PREFIX}duelo @pessoa`);continue;}await reply(`⚔️ @${digits(sender)} desafiou @${digits(t)} para um duelo!`,);continue;}
          if(cmd==="chance"){await reply(`🔮 Chance: ${Math.floor(Math.random()*101)}%`);continue;}
          if(cmd==="ppt"){const op=["pedra","papel","tesoura"],v=arg.toLowerCase(),b=random(op);if(!op.includes(v)){await reply(`Use ${PREFIX}ppt pedra|papel|tesoura`);continue;}const win=v===b?"Empate!":(["pedra:tesoura","papel:pedra","tesoura:papel"].includes(v+":"+b)?"Você venceu!":"Eu venci!");await reply(`Você: ${v}\nBot: ${b}\n${win}`);continue;}
          if(cmd==="verdade"){await reply("🎯 Verdade: qual segredo engraçado você pode contar?");continue;}
          if(cmd==="desafio"){await reply("🎲 Desafio: conte uma piada sem rir!");continue;}
          if(cmd==="piada"){await reply("😂 Por que o livro de matemática ficou triste? Porque tinha muitos problemas.");continue;}
          if(cmd==="regras"){await reply("📜 Respeite todos, evite spam, conteúdo impróprio e links não autorizados.");continue;}
          if(cmd==="alugar"||cmd==="planos"||cmd==="renovar"||cmd==="statusaluguel"){await reply("💎 Consulte o proprietário para planos, renovação e disponibilidade. Cobranças não são processadas pelo bot.");continue;}
          if(cmd==="play"||cmd==="playvideo"){if(!arg){await reply(`Use ${PREFIX}${cmd} nome`);continue;}const r=await yts(arg),vs=(r.videos||[]).slice(0,5);await reply(vs.map((v,i)=>`${i+1}. ${v.title}\n${v.url}`).join("\n\n")||"Nenhum resultado.");continue;}
          if(cmd==="ia"||cmd==="gemini"){if(!arg){await reply(`Use ${PREFIX}ia pergunta`);continue;}const key=process.env.GEMINI_API_KEY;if(!key){await reply("Configure GEMINI_API_KEY nas variáveis.");continue;}try{const model=process.env.GEMINI_MODEL||"gemini-2.5-flash",r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":key},body:JSON.stringify({contents:[{role:"user",parts:[{text:arg}]}],generationConfig:{maxOutputTokens:900}}),signal:AbortSignal.timeout(30000)}),d=await r.json();await reply(r.ok?(d.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("\n")||"Sem resposta.":"Erro na API Gemini.");}catch(e){await reply("Falha ao consultar IA.");}continue;}
          if(cmd==="calc"){try{if(!/^[\d\s()+\-*/%.]+$/.test(arg))throw Error();const result=Function('"use strict";return ('+arg+')')();if(!Number.isFinite(result))throw Error();await reply("🧮 "+result);}catch{await reply("Expressão inválida. Exemplo: /calc (10+5)*2");}continue;}
          if(cmd==="qr"){if(!arg){await reply(`Use ${PREFIX}qr texto`);continue;}const buf=await QRCode.toBuffer(arg);await sock.sendMessage(jid,{image:buf,caption:"QR Code"});continue;}
          if(cmd==="clima"){if(!arg){await reply(`Use ${PREFIX}clima cidade`);continue;}try{const r=await fetch("https://wttr.in/"+encodeURIComponent(arg)+"?format=3",{signal:AbortSignal.timeout(12000)});await reply(await r.text());}catch{await reply("Não foi possível consultar o clima.");}continue;}
          if(cmd==="traduzir"){const [lang,...words]=arg.split("|");if(!lang||!words.length){await reply(`Use ${PREFIX}traduzir pt|texto`);continue;}try{const r=await fetch("https://api.mymemory.translated.net/get?q="+encodeURIComponent(words.join("|"))+"&langpair=auto|"+encodeURIComponent(lang));const d=await r.json();await reply(d.responseData?.translatedText||"Tradução indisponível.");}catch{await reply("Falha na tradução.");}continue;}
          if(cmd==="s"||cmd==="toimg"){try{const b=await getMediaBuffer(sock,msg);const out=cmd==="s"?await sharp(b).webp().toBuffer():await sharp(b).png().toBuffer();await sock.sendMessage(jid,cmd==="s"?{sticker:out}:{image:out,caption:"Imagem convertida"});}catch(e){await reply("Responda a uma imagem ou figurinha compatível.");}continue;}
          if(cmd==="ttp"||cmd==="attp"){if(!arg){await reply(`Use ${PREFIX}${cmd} texto`);continue;}const svg=`<svg width="512" height="512"><rect width="100%" height="100%" fill="${cmd==="attp"?"#ff4d8d":"#2588ff"}"/><text x="50%" y="50%" font-size="48" fill="white" text-anchor="middle" dominant-baseline="middle">${arg.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c])).slice(0,80)}</text></svg>`;const out=await sharp(Buffer.from(svg)).webp().toBuffer();await sock.sendMessage(jid,{sticker:out});continue;}
          if(cmd==="statusauto"){const a=cfg.auto||{};await reply("⏰ AUTOMAÇÃO\n"+JSON.stringify(a));continue;}
          if(cmd==="abrirauto"||cmd==="fecharauto"||cmd==="msgauto"){if(!(await needAdmin()))continue;const [time,...rest]=arg.split("|");if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time||"")){await reply(`Use ${PREFIX}${cmd} HH:MM`);continue;}cfg.auto=cfg.auto||{};cfg.auto[cmd]={time,text:rest.join("|")};store.save();await reply("✅ Horário salvo. O agendamento será verificado pelo bot enquanto estiver online.");continue;}
          if(cmd==="addniver"){if(!(await needAdmin()))continue;const [date,...who]=arg.split("|");if(!/^\d{2}\/\d{2}$/.test(date||"")){await reply(`Use ${PREFIX}addniver DD/MM|nome`);continue;}cfg.birthdays=cfg.birthdays||[];cfg.birthdays.push({date,name:who.join("|")||"Integrante"});store.save();await reply("🎂 Aniversário cadastrado.");continue;}
          if(cmd==="aniversarios"){await reply("🎂 Aniversários:\n"+((cfg.birthdays||[]).map(x=>`${x.date} — ${x.name}`).join("\n")||"Nenhum cadastrado."));continue;}
          await reply(`Comando não reconhecido. Digite ${PREFIX}menu.`);
        }catch(e){log("Erro ao processar mensagem:",e.stack||e);try{await sock.sendMessage(msg.key.remoteJid,{text:"❌ Erro ao executar. Verifique os logs."},{quoted:msg});}catch{}}
      }
    });
    return sock;
  } finally { starting=false; }
}
const savedPrefix=store.db.settings.prefix;
if(savedPrefix) PREFIX=savedPrefix;
start().catch(e=>{log("Falha ao iniciar:",e.stack||e);process.exitCode=1;});
