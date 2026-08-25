const axios = require("axios");

// Cache kết quả theo IP để tránh gọi API lặp lại (ip-api free ~45 req/phút).
const cache = new Map();

/**
 * Lấy IP thật của client.
 * Ưu tiên header của Cloudflare / proxy vì req.socket.remoteAddress chỉ là IP của proxy.
 */
function getClientIp(req) {
    const h = req.headers;
    let ip =
        h["cf-connecting-ip"] ||            // Cloudflare (kể cả WARP)
        h["true-client-ip"] ||             // Cloudflare Enterprise / Akamai
        (h["x-forwarded-for"] ? h["x-forwarded-for"].split(",")[0] : null) ||
        h["x-real-ip"] ||                  // nginx
        req.socket.remoteAddress ||
        "";
    ip = ip.trim().replace(/^::ffff:/, ""); // bỏ prefix IPv4-mapped IPv6
    return ip;
}

function isLocalOrPrivate(ip) {
    if (!ip) return true;
    return (
        ip === "127.0.0.1" || ip === "::1" || ip === "localhost" ||
        ip.startsWith("10.") || ip.startsWith("192.168.") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
    );
}

/**
 * Tra countryCode theo IP qua ip-api (fallback khi không có cf-ipcountry).
 */
async function lookupCountry(ip) {
    if (isLocalOrPrivate(ip)) return null;
    if (cache.has(ip)) return cache.get(ip);
    let cc = null;
    try {
        const res = await axios.get(`http://ip-api.com/json/${ip}?fields=countryCode`, { timeout: 5000 });
        cc = (res.data && res.data.countryCode) || null;
    } catch (e) {
        console.warn(`[Geo] Lookup lỗi cho '${ip}': ${e.message}`);
    }
    cache.set(ip, cc);
    return cc;
}

/**
 * Chọn ngôn ngữ theo vị trí người truy cập: VN -> "vi", còn lại -> "en".
 * Ưu tiên header cf-ipcountry do Cloudflare cung cấp (chuẩn cho site sau Cloudflare,
 * đáng tin hơn việc geolocate IP egress của WARP). Không có thì fallback ip-api.
 * @param {object} req - request để đọc header cf-ipcountry
 */
async function detectLang(req) {
    const cf = (req && req.headers && req.headers["cf-ipcountry"] || "").toUpperCase();
    if (cf && cf !== "XX" && cf !== "T1") {
        const lang = cf === "VN" ? "vi" : "en";
        console.log(`[Geo] cf-ipcountry=${cf} -> ${lang}`);
        return lang;
    }

    const ip = getClientIp(req);
    if (isLocalOrPrivate(ip)) {
        console.log(`[Geo] IP '${ip}' local/private -> vi`);
        return "vi";
    }
    const cc = await lookupCountry(ip);
    const lang = cc === "VN" ? "vi" : "en";
    console.log(`[Geo] IP '${ip}' countryCode=${cc} -> ${lang}`);
    return lang;
}

module.exports = { getClientIp, detectLang, isLocalOrPrivate };
