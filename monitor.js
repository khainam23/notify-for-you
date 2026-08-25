const { checkDomain } = require("./index");
const { getAllMonitors, updateMonitorStatus } = require("./db");
const SMTP = require("./notification-providers/smtp");
const { DOWN } = require("./util");

const CHECK_INTERVAL = 60 * 1000; // 1 phút
const RETRY_COUNT = 2;            // retry 2 lần
const RETRY_DELAY = 10 * 1000;    // cách nhau 10s
const DOWN_THRESHOLD = 3 * 60 * 1000; // phải DOWN liên tục >= 3 phút mới gửi mail
// Mã "bị web chặn" (site vẫn sống, chỉ chặn checker) -> KHÔNG coi là down, không cảnh báo.
const BLOCKED_CODES = new Set([401, 403, 429, 451]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Check 1 domain, nếu DOWN thì retry RETRY_COUNT lần cách RETRY_DELAY.
 * Chỉ trả về DOWN khi tất cả lần thử đều fail (lỗi thực sự).
 * Nếu là mã bị chặn (403...) thì coi như KHÔNG down (site vẫn sống), không retry.
 */
async function checkWithRetry(url) {
    let result = await checkDomain(url);
    if (result.status === "UP" || BLOCKED_CODES.has(result.statusCode)) return result;

    for (let i = 1; i <= RETRY_COUNT; i++) {
        console.log(`[Monitor] ${url} DOWN (${result.msg}). Retry ${i}/${RETRY_COUNT} sau ${RETRY_DELAY / 1000}s...`);
        await sleep(RETRY_DELAY);
        result = await checkDomain(url);
        if (result.status === "UP" || BLOCKED_CODES.has(result.statusCode)) {
            console.log(`[Monitor] ${url} phục hồi/không tính down ở lần retry ${i}.`);
            return result;
        }
    }
    return result; // vẫn DOWN sau khi retry -> lỗi thực sự
}

async function runOnce() {
    let monitors;
    try {
        monitors = await getAllMonitors();
    } catch (e) {
        console.error("[Monitor] Không đọc được danh sách monitor:", e.message);
        return;
    }

    const now = Date.now();

    for (const m of monitors) {
        const result = await checkWithRetry(m.url);

        // Site bị chặn (403...) -> coi như đang sống, không cảnh báo. Giữ trạng thái UP, reset bộ đếm.
        const isBlocked = BLOCKED_CODES.has(result.statusCode);
        const isDown = result.status === "DOWN" && !isBlocked;

        if (!isDown) {
            // UP (hoặc bị chặn): reset mốc down + cờ đã cảnh báo
            try {
                await updateMonitorStatus(m.url, isBlocked ? "UP" : result.status, result.statusCode, result.ping, {
                    downSince: null,
                    alerted: 0,
                });
            } catch (e) {
                console.error(`[Monitor] Update DB lỗi cho ${m.url}:`, e.message);
            }
            continue;
        }

        // isDown = true: bắt đầu/tiếp tục đếm thời gian down
        const downSince = m.downSince || now;      // lần đầu down -> ghi mốc bây giờ
        const downFor = now - downSince;
        const alreadyAlerted = m.alerted === 1;
        // Đủ 3 phút down liên tục & chưa gửi -> gửi đúng 1 lần
        const shouldAlert = downFor >= DOWN_THRESHOLD && !alreadyAlerted;

        try {
            await updateMonitorStatus(m.url, "DOWN", result.statusCode, result.ping, {
                downSince,
                alerted: alreadyAlerted || shouldAlert ? 1 : 0,
            });
        } catch (e) {
            console.error(`[Monitor] Update DB lỗi cho ${m.url}:`, e.message);
        }

        if (shouldAlert) {
            console.log(`[Monitor] ${m.url} DOWN liên tục ${Math.round(downFor / 1000)}s -> gửi cảnh báo.`);
            await notifyEmail(m, result);
        } else if (!alreadyAlerted) {
            console.log(`[Monitor] ${m.url} DOWN ${Math.round(downFor / 1000)}s (chờ đủ ${DOWN_THRESHOLD / 1000}s mới báo).`);
        }
    }
}

function buildEmailHtml(url, result, lang) {
    const when = new Date().toLocaleString(lang === "vi" ? "vi-VN" : "en-US");
    const t = lang === "vi" ? {
        title: "🔴 Website đang gặp sự cố",
        intro: 'Hệ thống Notify247 phát hiện website của bạn <b>không truy cập được</b>:',
        website: "Website", statusL: "Trạng thái", code: "Mã lỗi", detail: "Chi tiết", time: "Thời gian",
        retry: `Đã tự động thử lại ${RETRY_COUNT} lần cách ${RETRY_DELAY / 1000}s trước khi gửi cảnh báo này.`,
        svcDesc: 'Đừng để website "chết" âm thầm mất khách! <b>DevOps Pro</b> giúp bạn giám sát hạ tầng 24/7, cảnh báo tức thì, tự động hóa CI/CD và tối ưu vận hành hệ thống chuyên nghiệp.',
        cta: "Tìm hiểu dịch vụ →",
    } : {
        title: "🔴 Your website is down",
        intro: "Notify247 detected that your website is <b>unreachable</b>:",
        website: "Website", statusL: "Status", code: "Error code", detail: "Details", time: "Time",
        retry: `Automatically retried ${RETRY_COUNT} times ${RETRY_DELAY / 1000}s apart before sending this alert.`,
        svcDesc: "Don't let your website fail silently and lose customers! <b>DevOps Pro</b> provides 24/7 infrastructure monitoring, instant alerts, CI/CD automation and professional operations optimization.",
        cta: "Explore the service →",
    };
    return `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1f2937">
  <div style="background:#dc2626;color:#fff;padding:20px 24px;border-radius:10px 10px 0 0">
    <h2 style="margin:0;font-size:20px">${t.title}</h2>
  </div>
  <div style="border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 10px 10px">
    <p>${t.intro}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr><td style="padding:6px 0;color:#6b7280">${t.website}</td><td style="padding:6px 0"><b>${url}</b></td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">${t.statusL}</td><td style="padding:6px 0;color:#dc2626"><b>DOWN</b></td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">${t.code}</td><td style="padding:6px 0">${result.statusCode || "N/A"}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">${t.detail}</td><td style="padding:6px 0">${result.msg}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">${t.time}</td><td style="padding:6px 0">${when}</td></tr>
    </table>
    <p style="font-size:12px;color:#9ca3af;margin-top:8px">${t.retry}</p>

    <div style="margin-top:28px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:10px;padding:20px 24px">
      <h3 style="margin:0 0 8px;color:#0369a1;font-size:16px">🚀 DevOps Pro by Examix</h3>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6">${t.svcDesc}</p>
      <a href="https://devopspro.examix.vn/"
         style="display:inline-block;background:#0284c7;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-size:14px;font-weight:bold">
        ${t.cta}
      </a>
      <p style="margin:12px 0 0;font-size:12px;color:#6b7280">https://devopspro.examix.vn/</p>
    </div>
  </div>
</div>`;
}

async function notifyEmail(monitor, result) {
    const emailChannels = (monitor.channels || []).filter((c) => c.type === "email" && c.destination);
    if (emailChannels.length === 0) return;

    const user = process.env.GMAIL_USER || process.env.SMTP_USER;
    const pass = process.env.GMAIL_PASS || process.env.SMTP_PASS;
    if (!user || !pass) {
        console.warn("[Monitor] Chưa cấu hình SMTP/Gmail credentials, bỏ qua gửi email.");
        return;
    }

    const provider = new SMTP();
    // monitorJSON + heartbeatJSON để SMTP provider chạy nhánh templating và dùng customBody (HTML).
    const monitorJSON = { name: monitor.url, url: monitor.url, type: "http" };
    const heartbeatJSON = { status: DOWN, timezone: "Local", localDateTime: new Date().toLocaleString("vi-VN") };

    for (const c of emailChannels) {
        const lang = c.lang === "vi" ? "vi" : "en";
        const subject = lang === "vi"
            ? `🔴 [Notify247] Website ${monitor.url} đang gặp sự cố`
            : `🔴 [Notify247] Your website ${monitor.url} is down`;
        const notification = {
            smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
            smtpPort: parseInt(process.env.SMTP_PORT || "465"),
            smtpSecure: process.env.SMTP_SECURE !== "false",
            smtpUsername: user,
            smtpPassword: pass,
            smtpFrom: process.env.SMTP_FROM || user,
            smtpTo: c.destination,
            htmlBody: true,
            customSubject: subject,
            customBody: buildEmailHtml(monitor.url, result, lang),
        };
        try {
            await provider.send(notification, `Website ${monitor.url} DOWN - ${result.msg}`, monitorJSON, heartbeatJSON);
            console.log(`[Monitor] Đã gửi email cảnh báo (${lang}) ${monitor.url} -> ${c.destination}`);
        } catch (e) {
            console.error(`[Monitor] Gửi email thất bại tới ${c.destination}:`, e.message);
        }
    }
}

function startMonitor() {
    console.log(`[Monitor] Bắt đầu giám sát định kỳ mỗi ${CHECK_INTERVAL / 1000}s (retry ${RETRY_COUNT}x/${RETRY_DELAY / 1000}s).`);
    // Chạy lần đầu sau 5s để server ổn định, sau đó lặp mỗi phút.
    setTimeout(function loop() {
        runOnce().catch((e) => console.error("[Monitor] runOnce lỗi:", e.message));
        setTimeout(loop, CHECK_INTERVAL);
    }, 5000);
}

module.exports = { startMonitor, runOnce, checkWithRetry };
