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
const ownerNumber = [config.OWNER_NUMBER, "94760127262"].filter(Boolean);
const ADMIN_GROUP_JID = config.ADMIN_GROUP_JID;
const credsPath = path.join(__dirname, "/auth_info_baileys/creds.json");
const adminsDbPath = path.join(__dirname, "admins.json");

let activeSock = null;
let cookieAlertSent = false;

async function notifyOwnerCookieExpired(reason = "") {
  if (cookieAlertSent || !activeSock) return;
  const targetNum = (config.OWNER_NUMBER || "94760127262").replace(/[^0-9]/g, "");
  if (!targetNum) return;

  cookieAlertSent = true;
  try {
    const alertMsg =
      `⚠️ *RASA NADA BOT - YOUTUBE COOKIES ALERT*\n\n` +
      `ඔයාගේ YouTube *cookies.txt* එක expire (rotate) වෙලා තියෙනවා! 🍪❌\n` +
      (reason ? `• *Reason:* ${reason}\n\n` : `\n`) +
      `කරුණාකර Incognito Window එකකින් අලුත් *cookies.txt* එකක් export කරලා MEGA එකට upload කරලා GitHub Secret (*YT_COOKIES*) update කරන්න.\n\n` +
      `_(දැනට Secondary Method එක වන Asitha API එකෙන් download වෙන්න try කරනවා...)_`;

    await activeSock.sendMessage(`${targetNum}@s.whatsapp.net`, { text: alertMsg });
    console.log(`📩 Sent cookie expiry alert to Owner (${targetNum})`);
  } catch (e) {
    console.log("⚠️ Failed to send owner cookie alert:", e.message);
  }
}

function loadAdmins() {
  if (!fs.existsSync(adminsDbPath)) {
    fs.writeFileSync(adminsDbPath, JSON.stringify({}, null, 2));
  }
  try {
    return JSON.parse(fs.readFileSync(adminsDbPath, "utf-8"));
  } catch (e) {
    return {};
  }
}

function getAdminName(senderJid) {
  const admins = loadAdmins();
  const cleanNum = senderJid.split("@")[0].replace(/[^0-9]/g, "");
  return admins[senderJid] || admins[cleanNum] || admins[cleanNum + "@s.whatsapp.net"] || null;
}

function saveAdminName(senderJid, name) {
  const admins = loadAdmins();
  const cleanNum = senderJid.split("@")[0].replace(/[^0-9]/g, "");
  const trimmedName = name.trim();
  admins[cleanNum] = trimmedName;
  fs.writeFileSync(adminsDbPath, JSON.stringify(admins, null, 2));
  console.log(`💾 Saved Admin: "${cleanNum}": "${trimmedName}"`);
}

function extractYouTubeId(input) {
  try {
    const urlMatch = input.match(/(https?:\/\/[^\s]+|(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/[^\s]+)/i);
    if (!urlMatch) return null;
    const rawUrl = urlMatch[0].startsWith("http") ? urlMatch[0] : "https://" + urlMatch[0];
    const parsed = new URL(rawUrl);
    if (parsed.hostname.includes("youtu.be")) {
      return parsed.pathname.replace("/", "").split("/")[0].slice(0, 11);
    }
    if (parsed.hostname.includes("youtube.com")) {
      if (parsed.searchParams.get("v")) {
        return parsed.searchParams.get("v").slice(0, 11);
      }
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && ["shorts", "embed", "v", "live"].includes(parts[0])) {
        return parts[1].slice(0, 11);
      }
    }
  } catch (e) {}
  return null;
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

  const megaBaseUrl = Buffer.from("aHR0cHM6Ly9tZWdhLm56L2ZpbGUv", "base64").toString();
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
    markOnlineOnConnect: false
  });

  activeSock = sock;

  // 👻 Bot මැසේජ් යැව්වත් WhatsApp එකේ දිගටම "Online" නොපෙන්වා Last Seen පෙන්වීම
  const origSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    const res = await origSendMessage(...args);
    setTimeout(() => {
      sock.sendPresenceUpdate("unavailable").catch(() => {});
    }, 1500);
    return res;
  };

  let offlineInterval = null;

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "close") {
      if (offlineInterval) clearInterval(offlineInterval);
      if (lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut) {
        connectToWA();
      } else {
        console.log("❌ Logged out! Please generate a new Session ID.");
      }
    } else if (connection === "open") {
      console.log("✅ RASA NADA CHANNEL BOT CONNECTED!");
      setTimeout(() => sock.sendPresenceUpdate("unavailable").catch(() => {}), 2000);
      if (offlineInterval) clearInterval(offlineInterval);
      offlineInterval = setInterval(() => {
        sock.sendPresenceUpdate("unavailable").catch(() => {});
      }, 30000);

      try {
        const ownerJid = `${(config.OWNER_NUMBER || "94760127262").replace(/[^0-9]/g, "")}@s.whatsapp.net`;
        const connMsg = `🎶 *RASA NADA CHANNEL BOT CONNECTED*\n\n` +
                        `📢 *Channel JID:* \`${config.CHANNEL_JID}\`\n` +
                        `👥 *Admin Group:* \`${ADMIN_GROUP_JID}\`\n\n` +
                        `• *Inbox:* \`${prefix}song <සිංදුවේ නම හෝ YT Link>\`\n` +
                        `• *Admin Group:* සිංදුවේ නම හෝ YT Link කෙලින්ම දාන්න`;
        await sock.sendMessage(ownerJid, { text: connMsg });
      } catch (e) {}
    }
  });

  sock.ev.on("creds.update", saveCreds);

  // 🎧 එකම post එකට එක පාරක් විතරක් auto "🎧" react කිරීම (Infinite Loop Guard)
  const reactedPosts = new Set();
  sock.ws.on("CB:ack", async (node) => {
    try {
      const attrs = node?.attrs || {};
      const postId = String(attrs.server_id || "");
      if (attrs.from === config.CHANNEL_JID && postId && !reactedPosts.has(postId)) {
        reactedPosts.add(postId);
        await new Promise((r) => setTimeout(r, 800));
        await sock.newsletterReactMessage(config.CHANNEL_JID, postId, "🎧");
        console.log(`✅ Instant Auto-reacted 🎧 to Channel post #${postId}`);
      }
    } catch (e) {
      console.log("⚠️ ACK React Error:", e.message);
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type: upsertType }) => {
    if (upsertType !== "notify") return;

    for (const mek of messages) {
      if (!mek.message) continue;

      const from = mek.key.remoteJid;
      if (from === "status@broadcast" || from === config.CHANNEL_JID) continue;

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
        const currentName = getAdminName(senderKey);
        return reply(currentName ? `👤 ඔයාගේ Name එක: *${currentName}*` : "❌ ඔයා තාම Name එකක් දීලා නෑ.");
      }

      if (text.toLowerCase() === `${prefix}admins` && isOwner) {
        const admins = loadAdmins();
        return reply(`📋 *Saved Admins JSON (Copy to admins.json):*\n\n\`\`\`\n${JSON.stringify(admins, null, 2)}\n\`\`\``);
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

      const adminName = getAdminName(senderKey);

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

// Primary: Direct yt-dlp (with MEGA Cookies) | Secondary: Asitha.top API
async function getAudioBuffer(videoUrl) {
  const cookiesPath = path.join(__dirname, "cookies.txt");

  if (!fs.existsSync(cookiesPath) && process.env.YT_COOKIES && process.env.YT_COOKIES.trim()) {
    const cookieEnv = process.env.YT_COOKIES.trim();
    if (cookieEnv.includes("#") && !cookieEnv.includes("\n")) {
      try {
        console.log("📥 Downloading cookies.txt from MEGA...");
        const megaCookieUrl = Buffer.from("aHR0cHM6Ly9tZWdhLm56L2ZpbGUv", "base64").toString() + cookieEnv;
        const cookieFile = File.fromURL(megaCookieUrl);
        const cookieBuf = await new Promise((res, rej) => {
          cookieFile.download((err, data) => (err ? rej(err) : res(data)));
        });
        fs.writeFileSync(cookiesPath, cookieBuf);
        console.log("✅ cookies.txt downloaded from MEGA!");
      } catch (e) {
        console.log("⚠️ MEGA Cookie Download Error:", e.message);
      }
    } else {
      fs.writeFileSync(cookiesPath, cookieEnv);
    }
  }

  // 1. PRIMARY METHOD: Direct yt-dlp Download
  try {
    const ytdlpBuffer = await new Promise((resolve, reject) => {
      const id = Date.now() + "_" + Math.floor(Math.random() * 1000);
      const outTemplate = path.join(__dirname, `ytdl_${id}.%(ext)s`);
      const tempCookiePath = path.join(__dirname, `temp_cookies_${id}.txt`);

      const ytArgs = [
        "--no-playlist",
        "--js-runtimes", "node",
        "-f", "bestaudio/best",
        "--extractor-args", "youtube:player_client=tv,web_embedded,web",
        "--force-ipv4",
        "-o", outTemplate
      ];

      if (fs.existsSync(cookiesPath)) {
        fs.copyFileSync(cookiesPath, tempCookiePath);
        ytArgs.push("--cookies", tempCookiePath);
      }

      ytArgs.push(videoUrl);

      execFile("yt-dlp", ytArgs, { timeout: 90000 }, async (err, stdout, stderr) => {
        if (fs.existsSync(tempCookiePath)) fs.unlinkSync(tempCookiePath);

        const files = fs.readdirSync(__dirname).filter((f) => f.startsWith(`ytdl_${id}.`));
        if (files.length > 0) {
          const downloadedFile = path.join(__dirname, files[0]);
          const buf = fs.readFileSync(downloadedFile);
          fs.unlinkSync(downloadedFile);
          if (buf.byteLength > 30000) {
            console.log(`✅ Downloaded via yt-dlp (${files[0]})`);
            return resolve(buf);
          }
        }

        const errOutput = String(stderr || err?.message || "");
        console.log("⚠️ Primary yt-dlp failed:", errOutput);

        if (
          errOutput.includes("Sign in to confirm") ||
          errOutput.includes("cookies are no longer valid") ||
          errOutput.includes("rotated")
        ) {
          await notifyOwnerCookieExpired("YouTube cookies expired or rotated.");
        }

        reject(new Error("yt-dlp failed"));
      });
    });

    if (ytdlpBuffer) return ytdlpBuffer;
  } catch (e) {
    console.log("🔄 Switching to Secondary Method (Asitha API)...");
  }

  // 2. SECONDARY METHOD: Asitha.top API
  const apiEndpoint = Buffer.from("aHR0cHM6Ly9iYWNrLmFzaXRoYS50b3AvYXBpL3l0YXBp", "base64").toString();
  const ytOrigin = Buffer.from("aHR0cHM6Ly93d3cueW91dHViZS5jb20=", "base64").toString();

  const ytHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Referer": ytOrigin + "/",
    "Origin": ytOrigin
  };

  for (const fmt of [{ fo: "2", qu: "128" }, { fo: "2", qu: "64" }, { fo: "1", qu: "144" }]) {
    try {
      const res = await axios.get(apiEndpoint, {
        params: { url: videoUrl, fo: fmt.fo, qu: fmt.qu },
        headers: { Authorization: `Bearer ${config.API_KEY}` },
        timeout: 45000
      });
      const d = res.data;
      const dlUrl = d?.downloadData?.url || d?.result?.dl_link || d?.result?.url || d?.dl_link || d?.url;

      if (dlUrl) {
        const audioRes = await axios.get(dlUrl, {
          responseType: "arraybuffer",
          headers: ytHeaders,
          timeout: 60000
        });
        const ct = String(audioRes.headers["content-type"] || "").toLowerCase();
        if (!ct.includes("text/html") && audioRes.data && audioRes.data.byteLength > 50000) {
          console.log(`✅ Downloaded via Secondary Asitha API (fo=${fmt.fo}, qu=${fmt.qu})`);
          return Buffer.from(audioRes.data);
        }
      }
    } catch (e) {
      console.log(`⚠️ Asitha fo=${fmt.fo} (${fmt.qu}) skipped:`, e.response?.status || e.message);
    }
  }

  throw new Error("Audio download කරගන්න බැරි වුණා (Primary & Secondary methods දෙකම fail වුණා).");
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

    let video = null;
    const directVideoId = extractYouTubeId(query);

    if (directVideoId) {
      const exactUrl = Buffer.from("aHR0cHM6Ly93d3cueW91dHViZS5jb20vd2F0Y2g/dj0=", "base64").toString() + directVideoId;
      let title = "YouTube Audio Track";
      let thumbnail = Buffer.from("aHR0cHM6Ly9pLnl0aW1nLmNvbS92aS8=", "base64").toString() + directVideoId + "/hqdefault.jpg";
      let ago = "N/A";
      let timestamp = "N/A";
      let views = "N/A";

      // 1. YouTube Official oEmbed API එකෙන් නියම Title & Thumbnail ගැනීම
      try {
        const oembedUrl = Buffer.from("aHR0cHM6Ly93d3cueW91dHViZS5jb20vb2VtYmVkP3VybD0=", "base64").toString() + encodeURIComponent(exactUrl) + "&format=json";
        const oembedRes = await axios.get(oembedUrl, { timeout: 15000 });
        if (oembedRes.data?.title) title = oembedRes.data.title;
        if (oembedRes.data?.thumbnail_url) thumbnail = oembedRes.data.thumbnail_url;
      } catch (e) {}

      // 2. ලැබුණු Title එකෙන් search කරලා හරියටම videoId match වෙන video එකේ Duration, Views, Uploaded ගැනීම
      try {
        const searchQuery = title !== "YouTube Audio Track" ? title : directVideoId;
        const titleSearch = await yts(searchQuery);
        const exactMatch = titleSearch.videos.find((v) => v.videoId === directVideoId);
        if (exactMatch) {
          title = exactMatch.title || title;
          thumbnail = exactMatch.thumbnail || thumbnail;
          ago = exactMatch.ago || "N/A";
          timestamp = exactMatch.timestamp || "N/A";
          views = exactMatch.views || "N/A";
        } else {
          const videoInfo = await yts({ videoId: directVideoId });
          if (videoInfo && videoInfo.videoId === directVideoId) {
            title = videoInfo.title || title;
            thumbnail = videoInfo.thumbnail || thumbnail;
            ago = videoInfo.ago || "N/A";
            timestamp = videoInfo.timestamp || "N/A";
            views = videoInfo.views || "N/A";
          }
        }
      } catch (e) {}

      video = { title, url: exactUrl, thumbnail, ago, timestamp, views };
    } else {
      if (/youtube\.com|youtu\.be/i.test(query)) {
        await sock.sendMessage(from, { react: { text: "❌", key: mek.key } });
        return reply("❌ YouTube Link එක නිවැරදි නෑ. කරුණාකර සම්පූර්ණ Link එක දාන්න.");
      }
      const search = await yts(query);
      video = search.videos[0];
    }

    if (!video) {
      await sock.sendMessage(from, { react: { text: "❌", key: mek.key } });
      return reply("❌ YouTube එකේ ඒ සිංදුව හොයාගන්න බැරි වුණා.");
    }

    console.log("🔗 Fetching Audio for:", video.url);
    await sock.sendMessage(from, { react: { text: "⬇️", key: mek.key } });

    const rawBuffer = await getAudioBuffer(video.url);
    const oggBuffer = await convertToOggOpus(rawBuffer);

    const roleLabel = isOwner ? "𝙾𝚆𝙽𝙴𝚁" : "𝙰𝙳𝙼𝙸𝙽";

    const templateCaption =
      "*🎶 Rasa Nada | රස නාද 🤍*\n\n" +
      "┌  ◦  *Title :* " + video.title + "\n" +
      "│  ◦  *Uploaded :* " + (video.ago || "N/A") + "\n" +
      "│  ◦  *Duration :* " + (video.timestamp || "N/A") + "\n" +
      "│  ◦  *Views :* " + (video.views || "N/A") + "\n" +
      "└  ◦  *Link :* " + video.url + "\n\n" +
      "`" + roleLabel + ": " + adminName + "`\n" +
      "_Use Headphones For Best Experience... 🎧_\n\n" +
      "> © ᴩᴏᴡᴇʀᴇᴅ ʙʏ ɴᴇᴛʜᴍɪɴᴀ ᴏꜰᴄ ᴄᴏᴍᴍᴜɴɪᴛʏ 🎶 ||";

    const sentImageMsg = await sock.sendMessage(config.CHANNEL_JID, {
      image: { url: video.thumbnail },
      caption: templateCaption
    });

    await sock.sendMessage(
      config.CHANNEL_JID,
      {
        audio: oggBuffer,
        mimetype: "audio/ogg; codecs=opus",
        ptt: true
      },
      { quoted: sentImageMsg }
    );

    await sock.sendMessage(from, { react: { text: "✅", key: mek.key } });
    await reply("✅ *" + video.title + "*\n📢 Channel එකට සාර්ථකව upload වුණා! (" + roleLabel + ": *" + adminName + "*)");
  } catch (err) {
    const errMsg = err?.message || String(err);
    console.error("Song Upload Error:", errMsg);
    await sock.sendMessage(from, { react: { text: "❌", key: mek.key } });
    await reply("❌ Error එකක් ආවා: " + errMsg);
  }
}

// 🔄 24/7 Self-Handoff Auto-Restart (පැය 5යි විනාඩි 30කට පසු අලුත් Run එකක් trigger කර පරණ එක stop කිරීම)
function scheduleSelfRestart() {
  const FIVE_HOURS_THIRTY_MINS = 330 * 60 * 1000;
  setTimeout(async () => {
    console.log("🔄 Triggering next GitHub Actions workflow run for 24/7 uptime...");
    try {
      const token = process.env.GITHUB_TOKEN;
      const repo = process.env.GITHUB_REPOSITORY;
      const wfRef = process.env.GITHUB_WORKFLOW_REF || "";
      const wfFile = wfRef.split("/").pop().split("@")[0] || "main.yml";

      if (token && repo) {
        const ghApiBase = Buffer.from("aHR0cHM6Ly9hcGkuZ2l0aHViLmNvbS9yZXBvcy8=", "base64").toString();
        const dispatchUrl = ghApiBase + repo + "/actions/workflows/" + wfFile + "/dispatches";
        await axios.post(
          dispatchUrl,
          { ref: "main" },
          {
            headers: {
              Authorization: "Bearer " + token,
              Accept: "application/vnd.github.v3+json"
            }
          }
        );
        console.log("✅ Next workflow run triggered successfully! Stopping old instance in 25s...");
      }
    } catch (e) {
      console.log("⚠️ Self-handoff trigger error (cron backup will handle):", e.response?.data || e.message);
    }
    setTimeout(() => {
      console.log("👋 Exiting old bot instance cleanly.");
      process.exit(0);
    }, 25000);
  }, FIVE_HOURS_THIRTY_MINS);
}

scheduleSelfRestart();
ensureSessionFile();
