const sqlite3 = require("@louislam/sqlite3").verbose();
const fs = require("fs");
const path = require("path");
const { normalizeUrl } = require("./index");

const DB_DIR = path.join(__dirname, "db");
const DB_PATH = path.join(DB_DIR, "monitors.sqlite");

// Ensure db directory exists
if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
}

let dbInstance = null;

function getDbConnection() {
    if (!dbInstance) {
        dbInstance = new sqlite3.Database(DB_PATH, (err) => {
            if (err) {
                console.error("[SQLite Error] Cannot open database:", err.message);
            } else {
                console.log("[SQLite DB] Connected to database at:", DB_PATH);
            }
        });
    }
    return dbInstance;
}

/**
 * Initialize SQLite table schema & migrations
 */
function initDb() {
    const db = getDbConnection();
    return new Promise((resolve, reject) => {
        const sql = `
            CREATE TABLE IF NOT EXISTS monitors (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT NOT NULL UNIQUE,
                channels TEXT DEFAULT '[]',
                status TEXT DEFAULT 'UP',
                status_code INTEGER,
                ping INTEGER,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        `;
        db.run(sql, (err) => {
            if (err) {
                console.error("[SQLite Error] Failed to create table:", err.message);
                return reject(err);
            }

            // Migration: đảm bảo các cột cần thiết tồn tại (channels, down_since, alerted)
            db.all("PRAGMA table_info(monitors);", (pragmaErr, columns) => {
                if (pragmaErr) return resolve(true);
                const names = (columns || []).map(c => c.name);
                const toAdd = [];
                if (!names.includes("channels")) toAdd.push("ADD COLUMN channels TEXT DEFAULT '[]'");
                if (!names.includes("down_since")) toAdd.push("ADD COLUMN down_since INTEGER");
                if (!names.includes("up_since")) toAdd.push("ADD COLUMN up_since INTEGER");
                if (!names.includes("alerted")) toAdd.push("ADD COLUMN alerted INTEGER DEFAULT 0");

                let pending = toAdd.length;
                if (pending === 0) return resolve(true);
                toAdd.forEach(clause => {
                    db.run(`ALTER TABLE monitors ${clause};`, (alterErr) => {
                        if (alterErr) console.warn("[SQLite Migration Warning]", alterErr.message);
                        if (--pending === 0) resolve(true);
                    });
                });
            });
        });
    });
}

/**
 * Save or update a domain monitor record into SQLite.
 * - Chỉ lưu vào DB nếu có thông tin kênh nhận thông báo (destination).
 * - Phân biệt chính xác từng đường dẫn (Path).
 * - Lưu danh sách các kênh (channels) dưới dạng mảng JSON Array (không dùng cột single channel / destination riêng lẻ).
 * @param {object} data - { url, channel, destination, status, statusCode, ping }
 */
function saveMonitor(data) {
    const db = getDbConnection();
    return new Promise((resolve, reject) => {
        let { url, channel, destination, status, statusCode, ping, lang } = data;

        // 1. Nếu KHÔNG có destination -> Không lưu vào SQLite DB
        if (!destination || destination.trim() === "") {
            console.log(`[SQLite DB] Skipped saving '${url}' because no notification destination was provided.`);
            return resolve(null);
        }

        // 2. Chuẩn hóa URL
        url = normalizeUrl(url);

        const newChannelObj = {
            type: channel || "telegram",
            destination: destination.trim(),
            lang: lang || "en",
            addedAt: new Date().toISOString()
        };

        // 3. Tìm record domain trong DB
        db.get(`SELECT * FROM monitors WHERE url = ?`, [url], (err, row) => {
            if (err) {
                console.error("[SQLite Error] Failed to query domain:", err.message);
                return reject(err);
            }

            let channelsArray = [];

            if (row) {
                // Parse mảng channels hiện có
                try {
                    if (row.channels && row.channels !== '[]') {
                        channelsArray = JSON.parse(row.channels);
                    }
                } catch (e) {
                    channelsArray = [];
                }

                // Kiểm tra trùng lặp kênh (type + destination)
                const exists = channelsArray.some(
                    c => c.type === newChannelObj.type && c.destination === newChannelObj.destination
                );

                if (!exists) {
                    channelsArray.push(newChannelObj);
                }

                // Cập nhật lại mảng channels và thông tin mới nhất
                const updateSql = `
                    UPDATE monitors
                    SET channels = ?, status = ?, status_code = ?, ping = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE url = ?;
                `;

                db.run(updateSql, [JSON.stringify(channelsArray), status || "UP", statusCode || null, ping || 0, url], function (updateErr) {
                    if (updateErr) {
                        console.error("[SQLite Error] Failed to update monitor channels:", updateErr.message);
                        return reject(updateErr);
                    }
                    console.log(`[SQLite DB] Updated domain '${url}' with ${channelsArray.length} channel(s)`);
                    resolve({ url, channels: channelsArray, status, ping });
                });
            } else {
                // Tạo mới record với mảng channels
                channelsArray = [newChannelObj];

                const insertSql = `
                    INSERT INTO monitors (url, channels, status, status_code, ping, updated_at)
                    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP);
                `;

                db.run(insertSql, [
                    url,
                    JSON.stringify(channelsArray),
                    status || "UP",
                    statusCode || null,
                    ping || 0
                ], function (insertErr) {
                    if (insertErr) {
                        console.error("[SQLite Error] Failed to insert monitor:", insertErr.message);
                        return reject(insertErr);
                    }
                    console.log(`[SQLite DB] Created new domain '${url}' with channel '${newChannelObj.type}'`);
                    resolve({ id: this.lastID, url, channels: channelsArray, status, ping });
                });
            }
        });
    });
}

/**
 * Get all monitored domains from SQLite with parsed channels array
 */
function getAllMonitors() {
    const db = getDbConnection();
    return new Promise((resolve, reject) => {
        const sql = `SELECT id, url, channels, status, status_code, ping, down_since, up_since, alerted, created_at, updated_at FROM monitors ORDER BY updated_at DESC;`;
        db.all(sql, [], (err, rows) => {
            if (err) {
                console.error("[SQLite Error] Failed to fetch monitors:", err.message);
                return reject(err);
            }

            const parsedRows = rows.map(r => {
                let channels = [];
                try {
                    channels = r.channels ? JSON.parse(r.channels) : [];
                } catch (e) {
                    channels = [];
                }
                return {
                    id: r.id,
                    url: r.url,
                    channels,
                    status: r.status,
                    statusCode: r.status_code,
                    ping: r.ping,
                    downSince: r.down_since || null,
                    upSince: r.up_since || null,
                    alerted: r.alerted ? 1 : 0,
                    createdAt: r.created_at,
                    updatedAt: r.updated_at
                };
            });

            resolve(parsedRows);
        });
    });
}

/**
 * Cập nhật trạng thái monitor sau mỗi lần check định kỳ (không đụng đến channels).
 * @param {string} url
 * @param {string} status - "UP" | "DOWN"
 * @param {number|null} statusCode
 * @param {number} ping
 * @param {object} [extra] - { downSince, alerted } để theo dõi thời gian down & đã cảnh báo chưa
 */
function updateMonitorStatus(url, status, statusCode, ping, extra = {}) {
    const db = getDbConnection();
    return new Promise((resolve, reject) => {
        const normalized = normalizeUrl(url);
        const downSince = extra.downSince === undefined ? null : extra.downSince;
        const upSince = extra.upSince === undefined ? null : extra.upSince;
        const alerted = extra.alerted ? 1 : 0;
        const sql = `
            UPDATE monitors
            SET status = ?, status_code = ?, ping = ?, down_since = ?, up_since = ?, alerted = ?, updated_at = CURRENT_TIMESTAMP
            WHERE url = ?;
        `;
        db.run(sql, [status || "UP", statusCode ?? null, ping || 0, downSince, upSince, alerted, normalized], function (err) {
            if (err) return reject(err);
            resolve(this.changes);
        });
    });
}

/**
 * Xóa 1 monitor theo id.
 */
function deleteMonitor(id) {
    const db = getDbConnection();
    return new Promise((resolve, reject) => {
        db.run(`DELETE FROM monitors WHERE id = ?`, [id], function (err) {
            if (err) return reject(err);
            resolve(this.changes);
        });
    });
}

// Auto init table on import
initDb().catch(() => {});

module.exports = {
    initDb,
    saveMonitor,
    getAllMonitors,
    updateMonitorStatus,
    deleteMonitor,
    DB_PATH,
};
