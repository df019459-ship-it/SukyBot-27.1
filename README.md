# SUKY-BOT V27.02 — Discloud

Base inicial de bot para **WhatsApp**, usando Baileys e Node.js.

## O que já está preparado
- Conexão WhatsApp por QR Code (primeira autenticação).
- Menu principal e submenus por categoria.
- Comandos básicos de proprietário e administração.
- Proteções configuráveis: antilink, antispam, antiporno (filtro básico de texto), antiflood e lista negra por grupo.
- Boas-vindas configuráveis por grupo com `/welcome on|off`.
- Ranking geral, diário, semanal e mensal com XP separado por período.
- XP, nível, perfil e ranking diário (armazenamento JSON local).
- `/ia pergunta` e `/gemini pergunta` consultam o Google Gemini.
- `/play` pesquisa vídeos/músicas e retorna resultados/links oficiais. Não baixa nem redistribui áudio protegido.
- Estrutura para ampliar o catálogo até 890 comandos.

## Requisitos
- Node.js 20 ou superior.
- Conta/projeto na Discloud.
- WhatsApp no aparelho para escanear o QR.

## Rodar localmente
1. Instale Node.js 20+.
2. Copie `.env.example` para `.env` e preencha `OWNER_NUMBER`.
3. Obtenha uma chave no Google AI Studio e configure `GEMINI_API_KEY` no `.env` (ou nas variáveis da Discloud). Nunca publique essa chave.
4. Execute `npm install`.
5. Execute `npm start`.
6. Escaneie o QR no terminal: WhatsApp > Aparelhos conectados > Conectar aparelho.

## Publicar na Discloud
1. Mantenha `package.json`, `discloud.config` e a pasta `src/` na raiz do ZIP.
2. Não envie `.env`, `node_modules/` nem `auth_info/` publicamente.
3. Compacte os arquivos do projeto e envie pelo painel/app da Discloud.
4. Configure `OWNER_NUMBER` e `PREFIX` nas variáveis de ambiente da hospedagem, se disponíveis.
5. Inicie o bot e consulte os logs para obter o QR na primeira conexão.

**Atenção:** a sessão WhatsApp precisa persistir entre reinícios. Configure armazenamento persistente na hospedagem; se o disco for efêmero, a autenticação poderá ser perdida.
Não compartilhe a pasta `auth_info/` nem o QR com terceiros.

## Comandos principais
- `/menu` — menu geral
- `/menudono`, `/menuadm`, `/menuseg`, `/menurank`, `/menudiv`, `/menufig`, `/menuauto`, `/menuutil`
- `/play nome` — pesquisa e mostra links
- `/ping`, `/perfil`, `/xp`, `/level`, `/rankdia`
- `/antilink on|off`, `/antispam on|off`, `/antiflood on|off`, `/antiporno on|off`, `/welcome on|off`
- `/ban @pessoa`, `/promover @pessoa`, `/rebaixar @pessoa`, `/abrirgp`, `/fechargp`
- `/alugar`, `/suporte`

## Limitações importantes
- A estrutura entregue não contém 890 implementações completas; os menus incluem itens planejados e não implementados.
- Os recursos de moderação exigem que o bot seja administrador do grupo.
- Alguns recursos dependem de compatibilidade da versão Baileys/WhatsApp.
- `/antiporno` é um filtro simples de texto; não faz análise confiável de imagens ou vídeos.
- `/limpar` não apaga todo o histórico do grupo: o WhatsApp não oferece ao bot uma operação geral para isso.
- `/play` faz pesquisa e apresenta links; não faz download de conteúdo protegido.

## Configurar Gemini
Defina `GEMINI_API_KEY` com sua chave da API do Google AI Studio e, opcionalmente, `GEMINI_MODEL` (padrão `gemini-2.5-flash`). Depois reinicie o bot. O comando é `/ia sua pergunta`. A chave deve ficar somente nas variáveis secretas da Discloud ou no `.env` local, nunca no código nem em grupos.

## Estado do desenvolvimento
Esta versão é uma atualização corretiva do projeto-base. O menu ainda contém comandos planejados que não foram implementados; eles não devem ser considerados recursos disponíveis. Os recursos de moderação precisam ser testados em grupos reais antes de uso amplo.
