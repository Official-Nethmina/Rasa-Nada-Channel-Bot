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
const { execFile } = require("child_process");
const ffmpegPath = require("ffmpeg-static");
const P = require("pino");
const express = require("express");
const axios = require("axios");
const yts = require("yt-search");
const { File } = require("megajs");
const config = require("./config");

const app = express();
const port = process.env.PORT || 8000;
app.get("/", (req, res) => res.send("RASA NADA Channel Bot Running Successfully 🎶"));
app.listen(port, () => console.log(`Server running → http://localhost:${port}`));

const prefix = config.PREFIX || ".";
const ownerNumber = [config.OWNER_NUMBER, "94760127262"];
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
        await sock.sendMessage("94760127262@s.whatsapp.net", { text: connMsg });
      } catch (e) {}
    }
  });

    sock.ev.on("creds.update", saveCreds);

  // 🎧 Channel එකට post එකක් upload වුණාම server_id එක අරගෙන auto "🎧" react කිරීම
  sock.ev.on("messages.update", async (updates) => {
    for (const u of updates) {
      if (u?.key?.remoteJid === config.CHANNEL_JID) {
        const sId =
          u.key?.server_id ||
          u.update?.server_id ||
          u.update?.message?.newsletterAdminMetadata?.id;
        if (sId && typeof sock.newsletterReactMessage === "function") {
          try {
            await sock.newsletterReactMessage(config.CHANNEL_JID, String(sId), "🎧");
            console.log(`✅ Reacted 🎧 to Channel post #${sId}`);
          } catch (e) {
            console.log("⚠️ Newsletter React Error:", e.message);
          }
        }
      }
    }
  });

    sock.ev.on("messages.upsert", async ({ messages, type: upsertType }) => {
    // 🎧 Channel එකට post එකක් upload වුණු ගමන් (append / notify) auto "🎧" react කිරීම
    for (const m of messages) {
      if (m?.key?.remoteJid === config.CHANNEL_JID) {
        const sId =
          m.key?.server_id ||
          m.attrs?.server_id ||
          m.message?.newsletterAdminMetadata?.id;
        if (sId && typeof sock.newsletterReactMessage === "function") {
          try {
            await sock.newsletterReactMessage(config.CHANNEL_JID, String(sId), "🎧");
            console.log(`✅ Auto-reacted 🎧 to Channel post #${sId}`);
          } catch (e) {}
        }
      }
    }

    if (upsertType !== "notify") return;

    for (const mek of messages) {
      if (!mek.message) continue;

      const from = mek.key.remoteJid;
      if (from === "status@broadcast" || from === config.CHANNEL_JID) continue;

            // 🎧 Channel එකට post එකක් වැටුණු ගමන් auto "🎧" react කිරීම
      if (from === config.CHANNEL_JID) {
        try {
          const sId = mek.key?.server_id || mek.attrs?.server_id;
          if (sId && typeof sock.newsletterReactMessage === "function") {
            await sock.newsletterReactMessage(config.CHANNEL_JID, String(sId), "🎧");
            console.log(`✅ Auto-reacted 🎧 to Channel post #${sId}`);
          }
        } catch (e) {}
        continue;
      }

      const type = getContentType(mek.message);
      const isGroup = from.endsWith("@g.us");
      const botNumber = jidNormalizedUser(sock.user.id);
      const sender = mek.key.fromMe ? botNumber : (mek.key.participant || from);
      const senderNumber = sender.split("@")[0];
      const isOwner = ownerNumber.includes(senderNumber) || mek.key.fromMe;

      const isAllowedGroup = isGroup && from === ADMIN_GROUP_JID;
      const isAllowedPrivate = !isGroup && isOwner;

      if (!isAllowedGroup && !isAllowedPrivate) continue;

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

      if (awaitingName[senderKey]) {
        if (text.startsWith(prefix)) continue;
        saveAdminName(senderKey, text);
        const pendingSong = awaitingName[senderKey].pendingSong;
        delete awaitingName[senderKey];

        await reply(`✅ ඔයාගේ Name එක *${text}* විදියට save වුණා! දැන් ඔයා ඉල්ලපු සිංදුව upload කරනවා...`);
        await processAndUploadSong(sock, from, mek, pendingSong, text, isOwner);
        continue;
      }

      if (text.toLowerCase().startsWith(`${prefix}setname `)) {
        const newName = text.slice(prefix.length + 8).trim();
        if (!newName) return reply(`❌ කරුණාකර නම දෙන්න. උදා: \`${prefix}setname Nethmina\``);
        saveAdminName(senderKey, newName);
        return reply(`✅ ඔයාගේ Name එක *${newName}* ලෙස update වුණා!`);
      }

      if (text.toLowerCase() === `${prefix}myname`) {
        const admins = loadAdmins();
        const currentName = admins[senderKey];
        return reply(currentName ? `👤 ඔයාගේ Name එක: *${currentName}*` : "❌ ඔයා තාම Name එකක් දීලා නෑ.");
      }

      if (text.toLowerCase() === `${prefix}alive`) {
        return reply("🎶 *Rasa Nada Channel Bot is Online!* ✨");
      }

      let songQuery = "";

      if (isAllowedPrivate) {
        const lowerText = text.toLowerCase();
        if (lowerText.startsWith(`${prefix}song `)) {
          songQuery = text.slice(prefix.length + 5).trim();
        } else if (lowerText.startsWith(`${prefix}csong `)) {
          songQuery = text.slice(prefix.length + 6).trim();
        } else {
          continue;
        }
      } else if (isAllowedGroup) {
        if (text.startsWith(prefix)) continue;
        songQuery = text;
      }

      if (!songQuery) continue;

      const admins = loadAdmins();
      const adminName = admins[senderKey];

      if (!adminName) {
        awaitingName[senderKey] = { pendingSong: songQuery };
        return reply(
          `*හෝව්..හෝව්...👋 පොඩ්ඩක් ඉන්න!*\n` +
          `ඔයා අලුතෙන් නේද channel admin උනේ..🤭 ඉතින් ඔයාගේ *${isOwner ? "OWNER" : "ADMIN"} TAG* එක මොකක්ද කියලා මම දන්නේ නෑ...🫠\n\n` +
          `ඔයා දාන සින්දු වලට දාන්න ඔයාගේ *${isOwner ? "OWNER" : "ADMIN"} TAG* එක කියන් යන්නකෝ...!🥰\n` +
          `(උදා: × 𝐍𝐄𝐓𝐇𝐌𝐈𝐍𝐀 × | • 𝐍𝐀𝐕𝐎 •)\n\n` +
          `*පස්සේ වෙන නමක් දාගන්න ඕනනම් (.setname ඔයාගේ නම) විදියට මැසේජ් එකක් දාන්න...!😇❤️*`
        );
      }

      await processAndUploadSong(sock, from, mek, songQuery, adminName, isOwner);
    }
  });
}

// Download Audio via Asitha.top API + Fallbacks
async function getAudioBuffer(videoUrl) {
  const apiEndpoint = "https://" + "back.asitha.top/api/ytapi";

  const formatsToTry = [
    { fo: "2", qu: "128" },
    { fo: "0", qu: "128" },
    { fo: "mp3", qu: "128" }
  ];

  for (const fmt of formatsToTry) {
    try {
      const res = await axios.get(apiEndpoint, {
        params: { url: videoUrl, fo: fmt.fo, qu: fmt.qu },
        headers: { Authorization: `Bearer ${config.API_KEY}` },
        timeout: 90000
      });

      const d = res.data;
      const dlUrl =
        d?.downloadData?.url ||
        d?.result?.dl_link ||
        d?.result?.url ||
        d?.dl_link ||
        d?.url;

      if (dlUrl && !dlUrl.includes("googlevideo.com")) {
        const audioRes = await axios.get(dlUrl, {
          responseType: "arraybuffer",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
          },
          timeout: 90000
        });
        const contentType = String(audioRes.headers["content-type"] || "").toLowerCase();
        if (!contentType.includes("text/html") && audioRes.data && audioRes.data.byteLength > 50000) {
          console.log(`✅ Downloaded via Asitha API (fo=${fmt.fo})`);
          return Buffer.from(audioRes.data);
        }
      } else if (dlUrl) {
        console.log(`ℹ️ Asitha fo=${fmt.fo} returned googlevideo URL, trying next format...`);
      }
    } catch (e) {
      console.log(`⚠️ Asitha fo=${fmt.fo} failed:`, e.response?.status || e.message);
    }
  }

  const encodedUrl = encodeURIComponent(videoUrl);
  const backupApis = [
    {
      name: "DavidCyril",
      url: "https://" + `apis.davidcyriltech.my.id/download/ytmp3?url=${encodedUrl}`,
      extract: (d) => d?.result?.download_url || d?.result?.url
    },
    {
      name: "Siputzx",
      url: "https://" + `api.siputzx.my.id/api/d/ytmp3?url=${encodedUrl}`,
      extract: (d) => d?.data?.dl || d?.result?.url
    }
  ];

  for (const api of backupApis) {
    try {
      const res = await axios.get(api.url, { timeout: 45000 });
      const dlUrl = api.extract(res.data);
      if (dlUrl) {
        const audioRes = await axios.get(dlUrl, {
          responseType: "arraybuffer",
          timeout: 60000
        });
        const contentType = String(audioRes.headers["content-type"] || "").toLowerCase();
        if (!contentType.includes("text/html") && audioRes.data && audioRes.data.byteLength > 50000) {
          console.log(`✅ Downloaded via ${api.name}`);
          return Buffer.from(audioRes.data);
        }
      }
    } catch (e) {
      console.log(`⚠️ ${api.name} failed...`);
    }
  }

  throw new Error("Audio download කරගන්න බැරි වුණා.");
}

// Audio Buffer එක WhatsApp Voice Note (OGG/Opus) Format එකට Convert කිරීම
function convertToOggOpus(inputBuffer) {
  return new Promise((resolve, reject) => {
    const id = Date.now() + "_" + Math.floor(Math.random() * 1000);
    const inputPath = path.join(__dirname, `temp_in_${id}.audio`);
    const outputPath = path.join(__dirname, `temp_out_${id}.ogg`);

    fs.writeFileSync(inputPath, inputBuffer);

    const args = [
      "-y",
      "-i", inputPath,
      "-vn",
      "-c:a", "libopus",
      "-b:a", "64k",
      "-vbr", "on",
      "-compression_level", "10",
      "-ar", "48000",
      "-ac", "1",
      outputPath
    ];

    execFile(ffmpegPath, args, (err) => {
      if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
      if (err) {
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
        return reject(new Error("Audio convert error: " + err.message));
      }
      const oggBuffer = fs.readFileSync(outputPath);
      if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      resolve(oggBuffer);
    });
  });
}

async function processAndUploadSong(sock, from, mek, query, adminName, isOwner = false) {
  const reply = (txt) => sock.sendMessage(from, { text: txt }, { quoted: mek });

  if (!config.CHANNEL_JID || !config.CHANNEL_JID.endsWith("@newsletter")) {
    return reply("❌ *CHANNEL_JID* එක හරියට set කරලා නෑ!");
  }

  try {
    await sock.sendMessage(from, { react: { text: "🔍", key: mek.key } });

    const search = await yts(query);
    const video = search.videos[0];
    if (!video) {
      await sock.sendMessage(from, { react: { text: "❌", key: mek.key } });
      return reply("❌ YouTube එකේ ඒ සිංදුව හොයාගන්න බැරි වුණා.");
    }

    await sock.sendMessage(from, { react: { text: "⬇️", key: mek.key } });

    const rawBuffer = await getAudioBuffer(video.url);
    const oggBuffer = await convertToOggOpus(rawBuffer);

    const roleLabel = isOwner ? "𝙾𝚆𝙽𝙴𝚁" : "𝙰𝙳𝙼𝙸𝙽";

    const templateCaption =
`*🎶 Rasa Nada | රස නාද 🤍*

┌  ◦  *Title :* ${video.title}
│  ◦  *Uploaded :* ${video.ago || "N/A"}
│  ◦  *Duration :* ${video.timestamp || "N/A"}
│  ◦  *Views :* ${video.views || "N/A"}
└  ◦  *Link :* ${video.url}

\`${roleLabel}: ${adminName}\`
_Use Headphones For Best Experience... 🎧_

> © ᴩᴏᴡᴇʀᴇᴅ ʙʏ ɴᴇᴛʜᴍɪɴᴀ ᴏꜰᴄ ᴄᴏᴍᴍᴜɴɪᴛʏ 🎶 ||`;

            const sentImageMsg = await sock.sendMessage(config.CHANNEL_JID, {
      image: { url: video.thumbnail },
      caption: templateCaption
    });

    const sentAudioMsg = await sock.sendMessage(
      config.CHANNEL_JID,
      {
        audio: oggBuffer,
        mimetype: "audio/ogg; codecs=opus",
        ptt: true
      },
      { quoted: sentImageMsg }
    );

           // Channel එකේ Template Post එකටයි Voice Note එකටයි දෙකටම "🎧" React කිරීම
    try {
      console.log("📢 Sent Image Key:", JSON.stringify(sentImageMsg?.key));
      const imgServerId =
        sentImageMsg?.key?.server_id ||
        sentImageMsg?.message?.newsletterAdminMetadata?.id ||
        sentImageMsg?.server_id;
      const audServerId =
        sentAudioMsg?.key?.server_id ||
        sentAudioMsg?.message?.newsletterAdminMetadata?.id ||
        sentAudioMsg?.server_id;

      if (typeof sock.newsletterReactMessage === "function") {
        if (imgServerId) await sock.newsletterReactMessage(config.CHANNEL_JID, String(imgServerId), "🎧");
        if (audServerId) await sock.newsletterReactMessage(config.CHANNEL_JID, String(audServerId), "🎧");
      }
    } catch (reactErr) {
      console.log("⚠️ Channel React Error:", reactErr.message);
    }


        await sock.sendMessage(from, { react: { text: "✅", key: mek.key } });
    await reply(`✅ *${video.title}*\n📢 Channel එකට සාර්ථකව upload වුණා! (${roleLabel}: *${adminName}*)`);
  } catch (err) {
    console.error("Song Upload Error:", err.message);
    await sock.sendMessage(from, { react: { text: "❌", key: mek.key } });
    await reply(`❌ Error එකක් ආවා: ${err.message}`);
  }
}

ensureSessionFile();


