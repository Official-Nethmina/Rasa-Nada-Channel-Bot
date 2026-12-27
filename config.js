const fs = require('fs');
if (fs.existsSync('config.env')) require('dotenv').config({ path: './config.env' });

module.exports = {
    SESSION_ID: process.env.SESSION_ID || "v2oQlaAJ#6d4Z3YcFuVCDiyL4p_ebYQSu4Z6SRWxuyW5xFlWa9hc",
    OWNER_NUMBER: process.env.OWNER_NUMBER || "94760127262",
    CHANNEL_JID: process.env.CHANNEL_JID || "120363xxxxxxxxxxxx@newsletter",
    ADMIN_GROUP_JID: process.env.ADMIN_GROUP_JID || "120363433215663340@g.us",
    API_KEY: process.env.API_KEY || "fa9872dba14131cc868688607dd85195fd52c16e56b56c254fb1069ad2eb6b95",
    PREFIX: process.env.PREFIX || "."
};
