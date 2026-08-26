try {
    require("dotenv").config();
} catch (e) {
    const fs = require("fs");
    const path = require("path");
    const envPath = path.join(__dirname, ".env");
    if (fs.existsSync(envPath)) {
        const lines = fs.readFileSync(envPath, "utf8").split("\n");
        for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
                const [key, ...vals] = trimmed.split("=");
                const val = vals.join("=").trim().replace(/^["']|["']$/g, "");
                if (key.trim() && process.env[key.trim()] === undefined) {
                    process.env[key.trim()] = val;
                }
            }
        }
    }
}
const axios = require("axios");
const Telegram = require("./notification-providers/telegram");
const Discord = require("./notification-providers/discord");
const SMTP = require("./notification-providers/smtp");

/**
  * Helper: Chuẩn hóa URL, tự động loại bỏ https:// hoặc http:// bị thừa
  */
function normalizeUrl(url) {
    if (!url) return "";
    let cleaned = url.trim();
    const isHttp = /^http:\/\//i.test(cleaned);
    // Loại bỏ lặp lại https://, http://, //
    cleaned = cleaned.replace(/^(https?:\/\/)+/gi, "").replace(/^\/\//, "");

    // Viết thường hostname, giữ nguyên path mở rộng nếu có
    const slashIndex = cleaned.indexOf("/");
    if (slashIndex !== -1) {
        const host = cleaned.substring(0, slashIndex).toLowerCase();
        const pathStr = cleaned.substring(slashIndex);
        cleaned = host + pathStr;
    } else {
        cleaned = cleaned.toLowerCase();
    }

    return isHttp ? `http://${cleaned}` : `https://${cleaned}`;
}

/**
 * 1. Hàm kiểm tra Domain / HTTP Status (Tương tự Uptime Kuma Monitor HTTP)
 * @param {string} url - URL cần kiểm tra
 * @param {object} [options] - Cấu hình bổ sung (timeout, headers, maxRedirects, v.v.)
 * @returns {Promise<{status: string, statusCode: number|null, statusText?: string, ping: number, msg: string}>}
 */
async function checkDomain(url, options = {}) {
    const targetUrl = normalizeUrl(url);
    const startTime = Date.now();
    const timeout = (options.timeout || 10) * 1000;

    const reqOptions = {
        url: targetUrl,
        method: (options.method || "get").toLowerCase(),
        timeout,
        headers: {
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
            "User-Agent": "Uptime-Kuma/2.5.3",
            ...(options.headers || {}),
        },
        maxRedirects: options.maxRedirects ?? 5,
        validateStatus: (status) => {
            if (options.validateStatus) {
                return options.validateStatus(status);
            }
            return status >= 200 && status < 300;
        },
    };

    try {
        const res = await axios.request(reqOptions);
        const ping = Date.now() - startTime;
        return {
            status: "UP",
            statusCode: res.status,
            statusText: res.statusText,
            msg: `${res.status} - ${res.statusText}`,
            ping,
        };
    } catch (err) {
        const ping = Date.now() - startTime;
        let msg = err.message;

        if (err.response) {
            const statusCode = err.response.status;
            msg = `${statusCode} - ${err.response.statusText || err.message}`;

            // Server VẪN trả mã thành công (2xx/3xx) — chỉ là kết nối chậm/ngắt giữa chừng.
            // Đây KHÔNG phải lỗi site sập, nên coi là UP để không báo động giả.
            if (statusCode >= 200 && statusCode < 400) {
                return {
                    status: "UP",
                    statusCode,
                    statusText: err.response.statusText,
                    msg: `${statusCode} - ${err.response.statusText || "OK"}`,
                    ping,
                };
            }

            // Có phản hồi HTTP với mã lỗi (4xx/5xx) -> lỗi HTTP thật -> DOWN (được phép gửi mail).
            return {
                status: "DOWN",
                statusCode,
                error: msg,
                msg,
                ping,
            };
        }

        // KHÔNG có phản hồi HTTP: lỗi mạng (timeout, DNS fail, connection refused...) HOẶC lỗi code.
        // Theo yêu cầu: chỉ cảnh báo khi có lỗi HTTP -> các trường hợp này KHÔNG gửi mail.
        return {
            status: "ERROR",
            statusCode: null,
            error: msg,
            msg,
            ping,
        };
    }
}

/**
 * 2. Hàm gửi tin nhắn qua Telegram (Hỗ trợ cấu hình mặc định từ .env)
 * @param {string|object} botTokenOrConfig - Telegram Bot Token hoặc object config
 * @param {string} chatIdOrMsg - Chat ID hoặc Nội dung tin nhắn
 * @param {string} [message] - Nội dung tin nhắn khi dùng tham số rời
 */
async function sendTelegram(botTokenOrConfig, chatIdOrMsg, message) {
    const provider = new Telegram();
    let notification;
    let msg;

    const defaultToken = process.env.TELEGRAM_BOT_TOKEN;
    const defaultChatId = process.env.TELEGRAM_CHAT_ID;

    if (typeof botTokenOrConfig === "object") {
        notification = {
            telegramBotToken: defaultToken,
            telegramChatID: defaultChatId,
            ...botTokenOrConfig,
        };
        msg = chatIdOrMsg;
    } else if (!message && defaultToken) {
        // Gọi dạng sendTelegram(chatId, message) sử dụng TELEGRAM_BOT_TOKEN từ .env
        notification = {
            telegramBotToken: defaultToken,
            telegramChatID: botTokenOrConfig,
        };
        msg = chatIdOrMsg;
    } else {
        notification = {
            telegramBotToken: botTokenOrConfig || defaultToken,
            telegramChatID: chatIdOrMsg || defaultChatId,
        };
        msg = message;
    }

    return await provider.send(notification, msg);
}

/**
 * 3. Hàm gửi tin nhắn qua Discord (Hỗ trợ cấu hình mặc định từ .env)
 * @param {string|object} webhookUrlOrConfig - Discord Webhook URL hoặc object config
 * @param {string} [message] - Nội dung tin nhắn
 */
async function sendDiscord(webhookUrlOrConfig, message) {
    const provider = new Discord();
    let notification;
    let msg;

    const defaultWebhook = process.env.DISCORD_WEBHOOK_URL;

    if (typeof webhookUrlOrConfig === "object") {
        notification = {
            discordWebhookUrl: defaultWebhook,
            discordWebhookURL: defaultWebhook,
            ...webhookUrlOrConfig,
        };
        msg = message;
    } else if (!message && defaultWebhook) {
        // Gọi dạng sendDiscord(message) sử dụng DISCORD_WEBHOOK_URL từ .env
        notification = {
            discordWebhookUrl: defaultWebhook,
            discordWebhookURL: defaultWebhook,
        };
        msg = webhookUrlOrConfig;
    } else {
        const url = webhookUrlOrConfig || defaultWebhook;
        notification = {
            discordWebhookUrl: url,
            discordWebhookURL: url,
        };
        msg = message;
    }

    return await provider.send(notification, msg);
}

/**
 * 4. Hàm gửi email qua Gmail / SMTP (Hỗ trợ cấu hình mặc định từ .env)
 * @param {string|object} smtpConfigOrUser - Email gửi hoặc object config
 * @param {string} [pass] - App Password
 * @param {string} [to] - Email người nhận
 * @param {string} [subject] - Tiêu đề
 * @param {string} [message] - Nội dung
 */
async function sendGmail(smtpConfigOrUser, pass, to, subject, message) {
    const provider = new SMTP();
    let notification;
    let msg;

    const envHost = process.env.SMTP_HOST || "smtp.gmail.com";
    const envPort = parseInt(process.env.SMTP_PORT || "465");
    const envSecure = process.env.SMTP_SECURE !== "false";
    const envUser = process.env.SMTP_USER || process.env.GMAIL_USER;
    const envPass = process.env.SMTP_PASS || process.env.GMAIL_PASS;
    const envFrom = process.env.SMTP_FROM || envUser;
    const envTo = to;

    if (typeof smtpConfigOrUser === "object") {
        notification = {
            smtpHost: envHost,
            smtpPort: envPort,
            smtpSecure: envSecure,
            smtpUsername: envUser,
            smtpPassword: envPass,
            smtpFrom: envFrom,
            smtpTo: envTo,
            ...smtpConfigOrUser,
        };
        msg = pass || "Notification Message";
    } else if (arguments.length <= 2 && envUser && envPass) {
        // Gọi dạng sendGmail(to, message) hoặc sendGmail(message) sử dụng env credentials
        const recipient = arguments.length === 2 ? smtpConfigOrUser : envTo;
        const bodyMsg = arguments.length === 2 ? pass : smtpConfigOrUser;

        notification = {
            smtpHost: envHost,
            smtpPort: envPort,
            smtpSecure: envSecure,
            smtpUsername: envUser,
            smtpPassword: envPass,
            smtpFrom: envFrom,
            smtpTo: recipient || envUser,
            customSubject: subject || "Notification Alert",
            customBody: bodyMsg || "Notification Content",
        };
        msg = bodyMsg || "Notification Alert";
    } else {
        notification = {
            smtpHost: envHost,
            smtpPort: envPort,
            smtpSecure: envSecure,
            smtpUsername: smtpConfigOrUser || envUser,
            smtpPassword: pass || envPass,
            smtpFrom: smtpConfigOrUser || envFrom,
            smtpTo: to || envTo,
            customSubject: subject || "Notification Alert",
            customBody: message || "Notification Content",
        };
        msg = message || "Notification Alert";
    }

    return await provider.send(notification, msg);
}


module.exports = {
    checkDomain,
    sendTelegram,
    sendDiscord,
    sendGmail,
    sendSMTP: sendGmail,
    normalizeUrl,
};


// Cho phép chạy trực tiếp "node server-2/index.js" để khởi động Web Server Landing Page
if (require.main === module) {
    require("./server");
}


