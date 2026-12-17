
const fs = require("fs");
const path = require("path");

// Salva dentro da pasta do bot, evitando a pasta /home sem permissão.
const FILE = path.join(__dirname, "data.json");

// Caminho antigo, usado para recuperar os dados existentes.
const OLD_FILE = path.join(__dirname, "..", "data.json");

const db = {
  settings: {},
  users: {},
  groups: {}
};

function normalizeDatabase(parsed) {
  const source =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};

  db.settings =
    source.settings && typeof source.settings === "object"
      ? source.settings
      : {};

  db.users =
    source.users && typeof source.users === "object"
      ? source.users
      : {};

  db.groups =
    source.groups && typeof source.groups === "object"
      ? source.groups
      : {};

  for (const [id, user] of Object.entries(db.users)) {
    if (!user || typeof user !== "object") {
      db.users[id] = {
        xp: 0,
        messages: 0,
        lastXp: 0,
        xpByDay: {}
      };
    } else {
      user.xp = Number.isFinite(user.xp) ? user.xp : 0;
      user.messages = Number.isFinite(user.messages)
        ? user.messages
        : 0;
      user.lastXp = Number.isFinite(user.lastXp)
        ? user.lastXp
        : 0;

      user.xpByDay =
        user.xpByDay && typeof user.xpByDay === "object"
          ? user.xpByDay
          : {};
    }
  }

  for (const [id, group] of Object.entries(db.groups)) {
    if (!group || typeof group !== "object") {
      db.groups[id] = {};
    }

    const cfg = db.groups[id];

    for (const key of [
      "antilink",
      "antispam",
      "antiflood",
      "antiporno",
      "welcome"
    ]) {
      cfg[key] = Boolean(cfg[key]);
    }

    cfg.muted = Array.isArray(cfg.muted) ? cfg.muted : [];
    cfg.blacklist = Array.isArray(cfg.blacklist)
      ? cfg.blacklist
      : [];

    cfg.warnings =
      cfg.warnings && typeof cfg.warnings === "object"
        ? cfg.warnings
        : {};
  }
}

function load() {
  let sourceFile = FILE;

  // Se ainda não existe o banco novo, tenta recuperar o antigo.
  if (!fs.existsSync(FILE) && fs.existsSync(OLD_FILE)) {
    sourceFile = OLD_FILE;
  }

  if (!fs.existsSync(sourceFile)) {
    console.log("Banco de dados novo. Será criado ao salvar.");
    return;
  }

  try {
    const content = fs.readFileSync(sourceFile, "utf8");
    normalizeDatabase(JSON.parse(content));

    console.log("Banco de dados carregado:", sourceFile);

    // Migra os dados antigos para a pasta do bot.
    if (sourceFile === OLD_FILE) {
      save();
      console.log("Banco de dados migrado para:", FILE);
    }
  } catch (error) {
    console.error("Falha lendo data.json:", error.message);

    try {
      const backup = `${sourceFile}.corrupt-${Date.now()}`;
      fs.copyFileSync(sourceFile, backup);
      console.error("Arquivo danificado preservado em:", backup);
    } catch (backupError) {
      console.error(
        "Não foi possível preservar data.json:",
        backupError.message
      );
    }
  }
}

function save() {
  const tmp = `${FILE}.tmp`;

  try {
    // Garante que a pasta de destino exista.
    fs.mkdirSync(path.dirname(FILE), { recursive: true });

    // Grava primeiro em arquivo temporário.
    fs.writeFileSync(
      tmp,
      JSON.stringify(db, null, 2),
      {
        encoding: "utf8",
        mode: 0o600
      }
    );

    // Substitui o banco somente após terminar a gravação.
    fs.renameSync(tmp, FILE);

  } catch (error) {
    try {
      if (fs.existsSync(tmp)) {
        fs.unlinkSync(tmp);
      }
    } catch (cleanupError) {
      console.error(
        "Falha removendo arquivo temporário:",
        cleanupError.message
      );
    }

    console.error(
      "Falha salvando data.json:",
      error.message
    );

    throw error;
  }
}

function group(id) {
  if (!db.groups[id]) {
    db.groups[id] = {
      antilink: false,
      antispam: false,
      antiflood: false,
      antiporno: false,
      welcome: false,
      muted: [],
      blacklist: [],
      warnings: {}
    };
  }

  return db.groups[id];
}

function user(id) {
  if (!db.users[id]) {
    db.users[id] = {
      xp: 0,
      messages: 0,
      lastXp: 0,
      xpByDay: {}
    };
  }

  const value = db.users[id];

  value.xpByDay =
    value.xpByDay && typeof value.xpByDay === "object"
      ? value.xpByDay
      : {};

  return value;
}

load();

module.exports = {
  db,
  save,
  group,
  user
};
