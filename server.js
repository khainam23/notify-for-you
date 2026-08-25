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
const http = require("http");
const fs = require("fs");
const path = require("path");
const { checkDomain, sendTelegram, sendDiscord, sendGmail } = require("./index");
const { saveMonitor, getAllMonitors, deleteMonitor } = require("./db");
const { startMonitor } = require("./monitor");
const { detectLang } = require("./geo");

const PORT = process.env.PORT || 3002;
const PUBLIC_DIR = path.join(__dirname, "public");
// Mật khẩu vào trang quản lý (đổi qua env ADMIN_PASSWORD trên prod).
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "...";

// MIME Types for static files
const MIME_TYPES = {
    ".html": "text/html; charset=UTF-8",
    ".css": "text/css; charset=UTF-8",
    ".js": "text/javascript; charset=UTF-8",
    ".json": "application/json; charset=UTF-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".svg": "image/svg+xml",
    ".xml": "application/xml; charset=UTF-8",
    ".txt": "text/plain; charset=UTF-8"
};

const server = http.createServer(async (req, res) => {
    // Enable CORS
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
    }

    const reqUrl = req.url.split("?")[0];

    // API Route: Trả về ngôn ngữ theo vị trí IP người truy cập (VN -> vi, khác -> en)
    if (req.method === "GET" && reqUrl === "/api/geo") {
        const lang = await detectLang(req);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ lang }));
    }

    // API Route: Check Domain & Record into SQLite
    if (req.method === "POST" && reqUrl === "/api/check-domain") {
        let body = "";
        req.on("data", chunk => { body += chunk.toString(); });
        req.on("end", async () => {
            try {
                const payload = JSON.parse(body || "{}");
                const { url, channel, destination } = payload;

                if (!url) {
                    res.writeHead(400, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ error: "Vui lòng nhập URL domain cần kiểm tra." }));
                }

                // Perform real domain check using Uptime engine logic
                const result = await checkDomain(url);

                // Ngôn ngữ theo vị trí IP người đăng ký (VN -> vi, khác -> en)
                const lang = await detectLang(req);

                // Save or update monitor entry into SQLite database
                try {
                    await saveMonitor({
                        url,
                        channel: channel || "telegram",
                        destination: destination || "",
                        status: result.status,
                        statusCode: result.statusCode,
                        ping: result.ping,
                        lang,
                    });
                } catch (dbErr) {
                    console.error("[SQLite Save Error]", dbErr.message);
                }

                // Send confirmation alert if destination configured
                if (destination) {
                    try {
                        const notifyMsg = `🚀 [Notify247] Đã bắt đầu giám sát website ${url}.\nTrạng thái hiện tại: ${result.status} (${result.ping}ms)`;
                        if (channel === "telegram") {
                            if (destination.includes(":")) {
                                const [token, chatId] = destination.split(":");
                                await sendTelegram(token.trim(), chatId.trim(), notifyMsg);
                            } else if (process.env.TELEGRAM_BOT_TOKEN) {
                                await sendTelegram(process.env.TELEGRAM_BOT_TOKEN, destination, notifyMsg);
                            }
                        } else if (channel === "discord") {
                            await sendDiscord(destination, notifyMsg);
                        } else if (channel === "email" && destination.includes("@")) {
                            if (process.env.GMAIL_USER && process.env.GMAIL_PASS) {
                                await sendGmail(process.env.GMAIL_USER, process.env.GMAIL_PASS, destination, "Xác nhận giám sát website", notifyMsg);
                            }
                        }
                    } catch (notifyErr) {
                        console.warn("[Notification Warning]", notifyErr.message);
                    }
                }

                res.writeHead(200, { "Content-Type": "application/json" });
                return res.end(JSON.stringify(result));
            } catch (err) {
                console.error("API Check Error:", err);
                res.writeHead(500, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({
                    status: "DOWN",
                    statusCode: 500,
                    error: err.message || "Lỗi server khi kiểm tra domain",
                    ping: 0,
                }));
            }
        });
        return;
    }

    // API Route: Get all recorded monitors from SQLite
    if (req.method === "GET" && reqUrl === "/api/monitors") {
        try {
            const list = await getAllMonitors();
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ total: list.length, monitors: list }));
        } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: err.message }));
        }
    }


    // ---- Admin APIs (yêu cầu mật khẩu qua header x-admin-password) ----
    if (reqUrl.startsWith("/api/admin/")) {
        if ((req.headers["x-admin-password"] || "") !== ADMIN_PASSWORD) {
            res.writeHead(401, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: "Sai mật khẩu" }));
        }

        // Danh sách monitor (kèm channels)
        if (req.method === "GET" && reqUrl === "/api/admin/monitors") {
            try {
                const list = await getAllMonitors();
                res.writeHead(200, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ total: list.length, monitors: list }));
            } catch (err) {
                res.writeHead(500, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ error: err.message }));
            }
        }

        // Xóa monitor theo id
        if (req.method === "POST" && reqUrl === "/api/admin/delete") {
            let body = "";
            req.on("data", (c) => { body += c.toString(); });
            req.on("end", async () => {
                try {
                    const { id } = JSON.parse(body || "{}");
                    if (!id) {
                        res.writeHead(400, { "Content-Type": "application/json" });
                        return res.end(JSON.stringify({ error: "Thiếu id" }));
                    }
                    const changes = await deleteMonitor(id);
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ deleted: changes }));
                } catch (err) {
                    res.writeHead(500, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ error: err.message }));
                }
            });
            return;
        }

        res.writeHead(404, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "Not found" }));
    }


    // Serve Static Files
    let filePath = path.join(PUBLIC_DIR, reqUrl === "/" ? "index.html" : reqUrl);
    
    // Safety check to prevent directory traversal
    if (!filePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        return res.end("Forbidden");
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            filePath = path.join(PUBLIC_DIR, "index.html");
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || "application/octet-stream";

        fs.readFile(filePath, (readErr, content) => {
            if (readErr) {
                res.writeHead(500, { "Content-Type": "text/plain" });
                return res.end("Internal Server Error");
            }
            res.writeHead(200, { "Content-Type": contentType });
            res.end(content);
        });
    });
});

server.listen(PORT, () => {
    console.log(`\n==================================================`);
    console.log(`🚀 Server-2 Landing Page đang chạy tại:`);
    console.log(`👉 http://localhost:${PORT}`);
    console.log(`==================================================\n`);
    startMonitor();
});
