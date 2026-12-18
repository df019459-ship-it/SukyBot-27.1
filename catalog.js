const menus = {
  menudono: ["👑 PAINEL DO DONO", ["/menudono","/statusbot","/reiniciar","/sync","/addpremium","/delpremium","/listpremium","/broadcast","/backup","/setprefix","/logs","/ajudadono"]],
  menuadm: ["🛡️ ADMINISTRAÇÃO", ["/ban @user","/add número","/promover @user","/rebaixar @user","/abrirgp","/fechargp","/nomegp texto","/descgp texto","/revogarlink","/marcar texto","/welcome on|off","/mutar @user","/desmutar @user","/adverter @user","/rmadv @user","/nomegp texto","/descgp texto","/revogarlink","/marcar texto","/hidetag texto","/limpar","/deletar"]],
  menuseg: ["🔒 SEGURANÇA / ANTI", ["/antilink on|off","/antispam on|off","/antiflood on|off","/antiporno on|off","/antilinkhard on|off","/listanegra","/addlistanegra número","/rmlistanegra número"]],
  menurank: ["🏆 XP • RANKS • LEVEL", ["/xp","/rank","/level","/rankdia","/ranksemanal","/rankmensal","/ranklevel","/rankxp","/perfil","/top10","/atividade @user"]],
  menudiv: ["🎮 BRINCADEIRAS E JOGOS", ["/duelo","/sortear","/casal","/chance pergunta","/ppt pedra|papel|tesoura","/verdade","/desafio","/piada"]],
  menufig: ["🎨 FIGURINHAS E MÍDIA", ["/s (responda uma imagem)","/toimg","/tomp3","/play nome","/playvideo nome","/attp texto","/ttp texto","/renomear"]],
  menuauto: ["⏰ AUTOMAÇÃO E HORÁRIOS", ["/abrirauto hora","/fecharauto hora","/msgauto hora|texto","/statusauto","/aniversarios","/addniver data"]],
  menuutil: ["⚙️ UTILIDADES E IA", ["/ia pergunta","/traduzir idioma|texto","/clima cidade","/calc conta","/qr texto","/regras","/dono","/ping"]],
  menualugar: ["💎 ALUGAR", ["/alugar","/planos","/renovar","/statusaluguel"]],
  menusuporte: ["🆘 SUPORTE", ["/suporte","/ajuda","/reportarproblema","/dono"]]
};
function mainMenu() {
 return `╭━━〔 🤖 SUZY-BOT V27.01〕━━╮
┃ 👑 Dono: T.K 5582996813027
┃ 🟢 Status: Online
┃ Prefixo: /
┃ Comandos disponíveis: consulte os menus
╰━━━━━━━━━━━━━━━━━━━━━━╯

📂 ESCOLHA UMA CATEGORIA:
${Object.entries(menus).map(([k,v],i)=>`${String(i+1).padStart(2,"0")} ➤ /${k} — ${v[0]}`).join("\n")}

💡 Digite o comando da categoria para abrir a lista.`;
}
function categoryMenu(key) {
 const m=menus[key];
 return m ? `${m[0]}\n\n${m[1].map((x,i)=>`${String(i+1).padStart(2,"0")}. ${x}`).join("\n")}\n\n↩️ Digite /menu para voltar.` : null;
}
module.exports = { menus, mainMenu, categoryMenu };
