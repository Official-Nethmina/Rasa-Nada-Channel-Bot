// ====================== IMPORTS ======================
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  getContentType,
  fetchLatestBaileysVersion,
  Browsers,
  jidNormalizedUser
} = require("@whiskeysockets/baileys");

const fs = require("fs");
const path = require("path");
const P = require("pino");
const express = require("express");
const axios = require("axios");
const yts = require("yt-search");
const { File } = require("megajs");
const config = require("./config");

// ====================== SERVER ======================
const app = express();
const port = process.env.PORT || 8000;
app.get("/", (req, res) => res.send("RASA NADA Channel Bot Running Successfully 🎶"));
app.listen(port, () => console.log(`Server running → http://localhost:${port}`));

// ====================== CONFIG & ADMIN DB ======================
const prefix = config.PREFIX || ".";
const ownerNumber = [config.OWNER_NUMBER];
const ADMIN_GROUP_JID = config.ADMIN_GROUP_JID;
const credsPath = path.join(__dirname, "/auth_info_baileys/creds.json");
const adminsDbPath = path.join(__dirname, "admins.json");

function loadAdmins() {
  if (!fs.existsSync(adminsDbPath)) {
    fs.writeFileSync(adminsDbPath, JSON.stringify({}, null, 2));
  }
  return JSON.parse(fs.readFileSync(adminsDbPath, "utf-8"));
}

function saveAdminName(senderJid, name) {
  const admins = loadAdmins();
  admins[senderJid] = name.trim();
  fs.writeFileSync(adminsDbPath, JSON.stringify(admins, null, 2));
}

const awaitingName = {};

// ====================== SESSION HANDLER ======================
async function ensureSessionFile() {
  const authFolder = path.join(__dirname, "/auth_info_baileys/");
  if (fs.existsSync(authFolder)) {
    fs.rmSync(authFolder, { recursive: true, force: true });
  }
  fs.mkdirSync(authFolder, { recursive: true });

  if (!config.SESSION_ID) {
    console.error("❌ SESSION_ID is missing!");
    process.exit(1);
  }

  const cleanId = config.SESSION_ID.includes("~")
    ? config.SESSION_ID.split("~")[1].trim()
    : config.SESSION_ID.trim();

  const megaBaseUrl = "https://" + "mega.nz/file/";
  console.log("📥 Downloading session from MEGA...");
  const file = File.fromURL(megaBaseUrl + cleanId);
  file.download((err, data) => {
    if (err) {
      console.error("❌ MEGA Session Download Error:", err);
      process.exit(1);
    }
    fs.writeFileSync(credsPath, data);
    console.log("✅ Session downloaded successfully!");
    connectToWA();
  });
}

// ====================== MAIN WHATSAPP CONNECTION ======================
async function connectToWA() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, "/auth_info_baileys/"));
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    logger: P({ level: "silent" }),
    printQRInTerminal: false,
    browser: Browsers.ubuntu("Chrome"),
    auth: state,
    version,
    syncFullHistory: false,
    markOnlineOnConnect: true
  });

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "close") {
      if (lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut) {
        connectToWA();
      } else {
        console.log("❌ Logged out! Please generate a new Session ID.");
      }
    } else if (connection === "open") {
      console.log("✅ RASA NADA CHANNEL BOT CONNECTED!");
      try {
        const connMsg = `🎶 *RASA NADA CHANNEL BOT CONNECTED*\n\n` +
                        `📢 *Channel JID:* \`${config.CHANNEL_JID}\`\n` +
                        `👥 *Admin Group:* \`${ADMIN_GROUP_JID}\`\n\n` +
                        `• *Inbox:* \`${prefix}song <සිංදුවේ නම>\`\n` +
                        `• *Admin Group:* සිංදුවේ නම කෙලින්ම දාන්න`;
        await sock.sendMessage(ownerNumber[0] + "@s.whatsapp.net", { text: connMsg });
      } catch (e) {}
    }
  });

  sock.ev.on("creds.update", saveCreds);

  // ====================== MESSAGE HANDLING ======================
  sock.ev.on("messages.upsert", async ({ messages, type: upsertType }) => {
    // පරණ offline messages මඟහැර අලුත් messages වලට විතරක් වැඩ කරන්න
    if (upsertType !== "notify") return;

    for (const mek of messages) {
      if (!mek.message) continue;

      const from = mek.key.remoteJid;
      if (from === "status@broadcast") continue;

      const type = getContentType(mek.message);
      const isGroup = from.endsWith("@g.us");
      const botNumber = jidNormalizedUser(sock.user.id);
      const sender = mek.key.fromMe ? botNumber : (mek.key.participant || from);
      const senderNumber = sender.split("@")[0];
      const isOwner = ownerNumber.includes(senderNumber) || mek.key.fromMe;

      // 🔒 ACCESS CONTROL
      const isAllowedGroup = isGroup && from === ADMIN_GROUP_JID;
      const isAllowedPrivate = !isGroup && isOwner;

      if (!isAllowedGroup && !isAllowedPrivate) continue;

      // Channel JID Finder (Owner ට Channel post එකක් forward කළාම JID එක දෙනවා)
      const forwardedInfo = mek.message?.extendedTextMessage?.contextInfo?.forwardedNewsletterMessageInfo;
      if (forwardedInfo && isOwner) {
        await sock.sendMessage(from, {
          text: `📢 *Channel JID:* \`${forwardedInfo.newsletterJid}\`\n📛 *Channel Name:* ${forwardedInfo.newsletterName}`
        }, { quoted: mek });
        continue;
      }

      const body =
        type === "conversation" ? mek.message.conversation :
        type === "extendedTextMessage" ? mek.message.extendedTextMessage.text : "";

      const text = body.trim();
      if (!text) continue;

      const reply = (txt) => sock.sendMessage(from, { text: txt }, { quoted: mek });
      const senderKey = jidNormalizedUser(sender);

      // 1️⃣ ADMIN NAME REGISTRATION CHECK (නම අහලා තිබුණා නම් ඒක save කරගැනීම)
      if (awaitingName[senderKey]) {
        if (text.startsWith(prefix)) continue;
        saveAdminName(senderKey, text);
        const pendingSong = awaitingName[senderKey].pendingSong;
        delete awaitingName[senderKey];

        await reply(`✅ ඔයාගේ Admin Name එක *${text}* විදියට save වුණා! දැන් ඔයා ඉල්ලපු සිංදුව upload කරනවා...`);
        await processAndUploadSong(sock, from, mek, pendingSong, text);
        continue;
      }

      // 2️⃣ ADMIN COMMANDS (.setname / .myname / .alive)
      if (text.toLowerCase().startsWith(`${prefix}setname `)) {
        const newName = text.slice(prefix.length + 8).trim();
        if (!newName) return reply(`❌ කරුණාකර නම දෙන්න. උදා: \`${prefix}setname Nethmina\``);
        saveAdminName(senderKey, newName);
        return reply(`✅ ඔයාගේ Admin Name එක *${newName}* ලෙස update වුණා!`);
      }

      if (text.toLowerCase() === `${prefix}myname`) {
        const admins = loadAdmins();
        const currentName = admins[senderKey];
        return reply(currentName ? `👤 ඔයාගේ Admin Name එක: *${currentName}*` : "❌ ඔයා තාම Admin Name එකක් දීලා නෑ.");
      }

      if (text.toLowerCase() === `${prefix}alive`) {
        return reply("🎶 *Rasa Nada Channel Bot is Online!* ✨");
      }

      // 3️⃣ SONG QUERY EXTRACTION (Inbox vs Group වෙනස් වෙන තැන)
      let songQuery = "";

      if (isAllowedPrivate) {
        // 🔒 Owner Private Inbox එකේදී prefix (.song / .csong) තිබුණොත් විතරයි ගන්නේ
        const lowerText = text.toLowerCase();
        if (lowerText.startsWith(`${prefix}song `)) {
          songQuery = text.slice(prefix.length + 5).trim();
        } else if (lowerText.startsWith(`${prefix}csong `)) {
          songQuery = text.slice(prefix.length + 6).trim();
        } else {
          // Prefix නැත්නම් inbox messages ignore කරනවා
          continue;
        }
      } else if (isAllowedGroup) {
        // 👥 Admin Group එකේදී prefix නැතුව කෙලින්ම සිංදුවේ නම ගන්නවා (වෙන "." commands ignore කරනවා)
        if (text.startsWith(prefix)) continue;
        songQuery = text;
      }

      if (!songQuery) continue;

      // 4️⃣ CHECK IF ADMIN HAS REGISTERED A NAME
      const admins = loadAdmins();
      const adminName = admins[senderKey];

      if (!adminName) {
        awaitingName[senderKey] = { pendingSong: songQuery };
        return reply(
          `👋 ආයුබෝවන් Admin!\n\n` +
          `Channel එකට සිංදු upload කරද්දී යටින් වැටෙන *ADMIN Tag* එකට ඔයාගේ නම දාන්න ඕන.\n` +
          `කරුණාකර දැන් **ඔයාගේ නම** reply කරන්න (උදා: *Nethmina*):`
        );
      }

      // 5️⃣ UPLOAD SONG TO CHANNEL
      await processAndUploadSong(sock, from, mek, songQuery, adminName);
    }
  });
}

// ====================== SONG SEARCH, DOWNLOAD & CHANNEL UPLOAD ======================
async function processAndUploadSong(sock, from, mek, query, adminName) {
  const reply = (txt) => sock.sendMessage(from, { text: txt }, { quoted: mek });

  if (!config.CHANNEL_JID || !config.CHANNEL_JID.endsWith("@newsletter")) {
    return reply("❌ *CHANNEL_JID* එක හරියට set කරලා නෑ!");
  }

  try {
    await sock.sendMessage(from, { react: { text: "🔍", key: mek.key } });

    // 1. YouTube Search
    const search = await yts(query);
    const video = search.videos[0];
    if (!video) {
      await sock.sendMessage(from, { react: { text: "❌", key: mek.key } });
      return reply("❌ YouTube එකේ ඒ සිංදුව හොයාගන්න බැරි වුණා.");
    }

    await sock.sendMessage(from, { react: { text: "⬇️", key: mek.key } });

    // 2. Asitha.top API Call
    const apiEndpoint = "https://" + "back.asitha.top/api/ytapi";
    const apiRes = await axios.get(apiEndpoint, {
      params: {
        url: video.url,
        fo: "1",
        qu: "128"
      },
      headers: {
        Authorization: `Bearer ${config.API_KEY}`
      },
      timeout: 120000
    });

    const resData = apiRes.data;
    const downloadUrl =
      resData?.downloadData?.url ||
      resData?.result?.dl_link ||
      resData?.result?.url ||
      resData?.dl_link ||
      resData?.url;

    if (!downloadUrl) {
      console.log("API Response:", JSON.stringify(resData));
