document.addEventListener("DOMContentLoaded", () => {
    // ---- i18n: tự chọn ngôn ngữ theo vị trí IP (VN -> vi, khác -> en) ----
    const I18N = {
        vi: {
            headerStatus: "Hệ thống đang hoạt động",
            heroBadge: "Tự động kiểm tra & Cảnh báo tức thì",
            heroTitle1: "Nhập Domain của bạn.",
            heroTitle2: "Chúng tôi lo phần còn lại.",
            heroSubtitle: "Giám sát tình trạng hoạt động 24/7, phát hiện sự cố sập trang, phản hồi chậm và nhận thông báo ngay lập tức qua Telegram, Discord hoặc Email.",
            btnSubmit: "Giám sát ngay",
            channelLabel: "Kênh nhận thông báo:",
            destPlaceholder: "Nhập Email nhận thông báo ...",
            metricHttp: "Trạng thái HTTP",
            metricPing: "Tốc độ phản hồi",
            metricInterval: "Tự động kiểm tra",
            metricIntervalVal: "Mỗi 60 Giây",
            modalTitle: "Bỏ qua nhận cảnh báo?",
            modalDesc1: "Bạn chưa nhập thông tin nhận cảnh báo (",
            modalDesc2: "). Bạn có muốn <strong>tiếp tục chỉ kiểm tra trạng thái</strong> mà không đăng ký nhận thông báo sự cố?",
            modalAddBtn: "Nhập kênh thông báo",
            modalSkipBtn: "Bỏ qua & Kiểm tra ngay",
            phTelegram: "Nhập Telegram Chat ID hoặc Token...",
            phDiscord: "Nhập Discord Webhook URL...",
            phEmail: "Nhập Email nhận thông báo...",
            statusUp: "Đang hoạt động (UP)",
            statusDown: (e) => `Gặp sự cố (${e})`,
            noResp: "Không có phản hồi",
            checkedAt: (t) => "Kiểm tra lúc " + t,
            confirmOn: (ch, d) => `Đã kích hoạt giám sát 24/7. Cảnh báo sẽ được gửi đến ${ch} (${d}).`,
            confirmOff: (ch) => `Đã kiểm tra xong. Bạn có thể nhập ${ch} để nhận cảnh báo tự động!`,
            connErr: "Không thể kết nối đến server kiểm tra",
            connErrShort: "Lỗi kết nối",
            locale: "vi-VN",
        },
        en: {
            headerStatus: "System is operational",
            heroBadge: "Automatic checks & Instant alerts",
            heroTitle1: "Enter your domain.",
            heroTitle2: "We handle the rest.",
            heroSubtitle: "Monitor uptime 24/7, detect outages and slow responses, and get instant alerts via Telegram, Discord or Email.",
            btnSubmit: "Monitor now",
            channelLabel: "Notification channel:",
            destPlaceholder: "Enter the email to receive alerts ...",
            metricHttp: "HTTP status",
            metricPing: "Response time",
            metricInterval: "Auto check",
            metricIntervalVal: "Every 60 seconds",
            modalTitle: "Skip alerts?",
            modalDesc1: "You haven't entered alert details (",
            modalDesc2: "). Do you want to <strong>only check the status</strong> without registering for outage alerts?",
            modalAddBtn: "Enter channel",
            modalSkipBtn: "Skip & Check now",
            phTelegram: "Enter Telegram Chat ID or Token...",
            phDiscord: "Enter Discord Webhook URL...",
            phEmail: "Enter the email to receive alerts...",
            statusUp: "Operational (UP)",
            statusDown: (e) => `Down (${e})`,
            noResp: "No response",
            checkedAt: (t) => "Checked at " + t,
            confirmOn: (ch, d) => `24/7 monitoring activated. Alerts will be sent to ${ch} (${d}).`,
            confirmOff: (ch) => `Check complete. Enter ${ch} to receive automatic alerts!`,
            connErr: "Unable to reach the check server",
            connErrShort: "Connection error",
            locale: "en-US",
        },
    };

    let LANG = "vi";
    let T = I18N.vi;

    function applyI18n() {
        document.documentElement.lang = LANG;
        document.querySelectorAll("[data-i18n]").forEach((el) => {
            const val = T[el.getAttribute("data-i18n")];
            if (val != null && typeof val !== "function") el.innerHTML = val;
        });
        document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
            const val = T[el.getAttribute("data-i18n-ph")];
            if (val != null && typeof val !== "function") el.placeholder = val;
        });
    }

    // Fetch ngôn ngữ theo IP rồi áp dụng (mặc định vi nếu lỗi)
    fetch("/api/geo")
        .then((r) => r.json())
        .then((d) => {
            LANG = d.lang === "en" ? "en" : "vi";
            T = I18N[LANG];
            applyI18n();
            destinationInput.placeholder = placeholders[
                document.querySelector("input[name='channel']:checked").value
            ] || T.destPlaceholder;
        })
        .catch(() => { applyI18n(); });

    const monitorForm = document.getElementById("monitorForm");
    const domainInput = document.getElementById("domainInput");
    const submitBtn = document.getElementById("submitBtn");
    const resultCard = document.getElementById("resultCard");
    const destinationInput = document.getElementById("destinationInput");
    const channelChips = document.querySelectorAll(".channel-chip");

    // Dynamic placeholder for notification channel selection (theo ngôn ngữ hiện tại)
    const placeholders = {
        get telegram() { return T.phTelegram; },
        get discord() { return T.phDiscord; },
        get email() { return T.phEmail; },
    };

    channelChips.forEach(chip => {
        chip.addEventListener("click", () => {
            channelChips.forEach(c => c.classList.remove("active"));
            chip.classList.add("active");

            const radio = chip.querySelector("input[type='radio']");
            radio.checked = true;

            const channel = radio.value;
            destinationInput.placeholder = placeholders[channel] || "Nhập thông tin nhận thông báo...";
        });
    });

    // Helper: Tự động loại bỏ prefix https://, http:// hoặc thừa ký tự khi người dùng nhập/dán
    function cleanDomainPrefix(val) {
        if (!val) return "";
        let cleaned = val.trim();
        // Xóa lặp lại https://, http://, // ở đầu chuỗi
        cleaned = cleaned.replace(/^(https?:\/\/)+/gi, "");
        cleaned = cleaned.replace(/^\/\//, "");
        return cleaned;
    }

    // Xử lý tự động khi người dùng nhập hoặc dán (paste)
    domainInput.addEventListener("input", () => {
        const cleaned = cleanDomainPrefix(domainInput.value);
        if (cleaned !== domainInput.value) {
            domainInput.value = cleaned;
        }
    });

    domainInput.addEventListener("paste", () => {
        setTimeout(() => {
            domainInput.value = cleanDomainPrefix(domainInput.value);
        }, 10);
    });

    // Modal Elements & Handlers
    const confirmModal = document.getElementById("confirmModal");
    const modalAddChannelBtn = document.getElementById("modalAddChannelBtn");
    const modalSkipBtn = document.getElementById("modalSkipBtn");
    const modalChannelName = document.getElementById("modalChannelName");

    let isSkipConfirmed = false;

    function openModal(channelName) {
        modalChannelName.textContent = channelName.toUpperCase();
        confirmModal.classList.remove("hidden");
    }

    function closeModal() {
        confirmModal.classList.add("hidden");
    }

    modalAddChannelBtn.addEventListener("click", () => {
        closeModal();
        destinationInput.focus();
    });

    modalSkipBtn.addEventListener("click", () => {
        isSkipConfirmed = true;
        closeModal();
        monitorForm.requestSubmit();
    });

    // Form Submission
    monitorForm.addEventListener("submit", async (e) => {
        e.preventDefault();

        let rawDomain = cleanDomainPrefix(domainInput.value);
        if (!rawDomain) return;

        // Cập nhật lại ô input sạch đẹp
        domainInput.value = rawDomain;

        // Chuẩn hóa thành URL đầy đủ gửi lên backend
        const domain = "https://" + rawDomain;

        const selectedChannel = document.querySelector("input[name='channel']:checked").value;
        const destination = destinationInput.value.trim();

        // Kiểm tra nếu chưa nhập địa chỉ nhận thông báo và chưa bấm "Bỏ qua & Kiểm tra ngay"
        if (!destination && !isSkipConfirmed) {
            openModal(selectedChannel);
            return;
        }

        // Reset cờ xác nhận sau khi qua kiểm tra
        isSkipConfirmed = false;

        // UI Loading State
        submitBtn.classList.add("loading");
        submitBtn.disabled = true;


        try {
            // Call API endpoint to check domain & start monitor
            const response = await fetch("/api/check-domain", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    url: domain,
                    channel: selectedChannel,
                    destination: destination
                }),
            });

            const data = await response.json();

            // Display Results
            displayResult(domain, data, selectedChannel, destination);
        } catch (error) {
            console.error("Lỗi khi kiểm tra domain:", error);
            // Fallback display
            displayResult(domain, {
                status: "DOWN",
                statusCode: 500,
                error: T.connErr,
                msg: T.connErrShort,
                ping: 0
            }, selectedChannel, destination);
        } finally {
            submitBtn.classList.remove("loading");
            submitBtn.disabled = false;
        }
    });

    function displayResult(domain, data, channel, destination) {
        const resTargetUrl = document.getElementById("resTargetUrl");
        const resCheckTime = document.getElementById("resCheckTime");
        const resStatusBadge = document.getElementById("resStatusBadge");
        const resStatusText = document.getElementById("resStatusText");
        const resCode = document.getElementById("resCode");
        const resPing = document.getElementById("resPing");
        const resConfirmMsg = document.getElementById("resConfirmMsg");

        resTargetUrl.textContent = domain;
        resCheckTime.textContent = T.checkedAt(new Date().toLocaleTimeString(T.locale));

        const isUp = data.status === "UP";

        // Status Badge UI
        if (isUp) {
            resStatusBadge.className = "status-badge status-up";
            resStatusText.textContent = T.statusUp;
            resPing.className = "metric-value highlight-green";
        } else {
            resStatusBadge.className = "status-badge status-down";
            resStatusText.textContent = T.statusDown(data.error || "DOWN");
            resPing.className = "metric-value";
        }

        resCode.textContent = data.statusCode ? `${data.statusCode} ${data.statusText || ""}` : T.noResp;
        resPing.textContent = data.ping ? `${data.ping} ms` : "--";

        if (destination) {
            resConfirmMsg.textContent = T.confirmOn(channel.toUpperCase(), destination);
        } else {
            resConfirmMsg.textContent = T.confirmOff(channel.toUpperCase());
        }

        resultCard.classList.remove("hidden");
        resultCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
});
