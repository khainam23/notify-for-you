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
 * Trả về mã ngôn ngữ theo vị trí IP: VN -> "vi", còn lại -> "en".
 * IP nội bộ/localhost (dev) mặc định "vi". Lỗi tra cứu -> "en".
 */
async function detectLang(ip) {
    if (isLocalOrPrivate(ip)) {
        console.log(`[Geo] IP '${ip}' là local/private -> vi`);
        return "vi";
    }
    if (cache.has(ip)) return cache.get(ip);

    let lang = "en";
    let cc = "?";
    try {
        const res = await axios.get(`http://ip-api.com/json/${ip}?fields=countryCode`, { timeout: 5000 });
        cc = res.data && res.data.countryCode;
        if (cc === "VN") lang = "vi";
    } catch (e) {
        console.warn(`[Geo] Lookup lỗi cho '${ip}': ${e.message}`);
    }
    console.log(`[Geo] IP '${ip}' countryCode=${cc} -> ${lang}`);
    cache.set(ip, lang);
    return lang;
}

module.exports = { getClientIp, detectLang, isLocalOrPrivate };
