document.addEventListener("DOMContentLoaded", () => {
    const monitorForm = document.getElementById("monitorForm");
    const domainInput = document.getElementById("domainInput");
    const submitBtn = document.getElementById("submitBtn");
    const resultCard = document.getElementById("resultCard");
    const destinationInput = document.getElementById("destinationInput");
    const channelChips = document.querySelectorAll(".channel-chip");

    // Dynamic placeholder for notification channel selection
    const placeholders = {
        telegram: "Nhập Telegram Chat ID hoặc Token...",
        discord: "Nhập Discord Webhook URL...",
        email: "Nhập Email nhận thông báo..."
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
                error: "Không thể kết nối đến server kiểm tra",
                msg: "Lỗi kết nối",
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
        resCheckTime.textContent = "Kiểm tra lúc " + new Date().toLocaleTimeString("vi-VN");

        const isUp = data.status === "UP";

        // Status Badge UI
        if (isUp) {
            resStatusBadge.className = "status-badge status-up";
            resStatusText.textContent = "Đang hoạt động (UP)";
            resPing.className = "metric-value highlight-green";
        } else {
            resStatusBadge.className = "status-badge status-down";
            resStatusText.textContent = `Gặp sự cố (${data.error || "DOWN"})`;
            resPing.className = "metric-value";
        }

        resCode.textContent = data.statusCode ? `${data.statusCode} ${data.statusText || ""}` : "Không có phản hồi";
        resPing.textContent = data.ping ? `${data.ping} ms` : "--";

        if (destination) {
            resConfirmMsg.textContent = `Đã kích hoạt giám sát 24/7. Cảnh báo sẽ được gửi đến ${channel.toUpperCase()} (${destination}).`;
        } else {
            resConfirmMsg.textContent = `Đã kiểm tra xong. Bạn có thể nhập ${channel.toUpperCase()} để nhận cảnh báo tự động!`;
        }

        resultCard.classList.remove("hidden");
        resultCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
});
