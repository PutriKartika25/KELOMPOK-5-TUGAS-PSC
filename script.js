/* =========================================
   GROQCHAT - FRONTEND & DASHBOARD
   File: script.js

   Backend endpoint yang diharapkan:
   POST /api/chat
   GET  /api/usage

   API key Groq disimpan di backend, bukan di sini.
   ========================================= */

"use strict";

// ==========================================
// 1. KONFIGURASI
// ==========================================

const DEFAULT_API_BASE_URL = "http://localhost:3003";

function getApiBaseUrl() {
    const configured = (
        window.GROQCHAT_API_BASE_URL ||
        localStorage.getItem("groqchat-api-base-url") ||
        ""
    ).trim();

    if (configured) {
        return configured.replace(/\/+$/, "");
    }

    const hostname = window.location.hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1") {
        return `http://${hostname}:3003`;
    }

    return DEFAULT_API_BASE_URL;
}

const API_BASE_URL = getApiBaseUrl();

const CHAT_ENDPOINT = `${API_BASE_URL}/api/chat`;
const USAGE_ENDPOINT = `${API_BASE_URL}/api/usage`;
const CHAT_HISTORY_STORAGE_KEY = "groqchat-history-v1";

const DEMO_TOKEN_LIMIT = null;

let conversation = [];
let chatHistories = [];
let activeChatId = null;
let chartInstance = null;
let isSending = false;

const usage = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    totalRequests: 0,
    tokenLimit: DEMO_TOKEN_LIMIT,
    history: []
};

// ==========================================
// 2. AMBIL ELEMEN HTML
// ==========================================

const elements = {
    chatForm: document.getElementById("chatForm"),
    userInput: document.getElementById("userInput"),
    sendBtn: document.getElementById("sendBtn"),
    chatMessages: document.getElementById("chatMessages"),
    clearChatBtn: document.getElementById("clearChatBtn"),
    newChatBtn: document.getElementById("newChatBtn"),
    chatHistoryList: document.getElementById("chatHistoryList"),
    chatHistoryEmpty: document.getElementById("chatHistoryEmpty"),
    chatHistoryStatus: document.getElementById("chatHistoryStatus"),

    totalTokens: document.getElementById("totalTokens"),
    inputTokens: document.getElementById("inputTokens"),
    outputTokens: document.getElementById("outputTokens"),
    totalRequests: document.getElementById("totalRequests"),

    tokenUsageText: document.getElementById("tokenUsageText"),
    tokenProgress: document.getElementById("tokenProgress"),
    tokenProgressTrack: document.getElementById("tokenProgressTrack"),
    usagePercentage: document.getElementById("usagePercentage"),
    remainingTokens: document.getElementById("remainingTokens"),
    limitStatus: document.getElementById("limitStatus"),

    connectionStatus: document.getElementById("connectionStatus"),
    modelName: document.getElementById("modelName"),
    tokenChart: document.getElementById("tokenChart"),
    chartMessage: document.getElementById("chartMessage")
};

// ==========================================
// 3. FUNGSI BANTU
// ==========================================

function formatNumber(value) {
    return new Intl.NumberFormat("id-ID").format(
        Math.max(0, Number(value) || 0)
    );
}

function getNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0
        ? number
        : fallback;
}

function setConnectionStatus(message, connected = false) {
    if (!elements.connectionStatus) return;

    elements.connectionStatus.textContent = message;

    const dot = elements.connectionStatus.querySelector(".status-dot");
    if (dot) {
        dot.style.backgroundColor = connected
            ? "#16a36a"
            : "#e9a23b";
    }
}

function scrollChatToBottom() {
    elements.chatMessages.scrollTop =
        elements.chatMessages.scrollHeight;
}

// ==========================================
// 4. MENAMPILKAN PESAN CHAT
// ==========================================

function renderMessageBody(contentEl, paragraphEl, rawText, isUser) {
    const oldCitation = contentEl.querySelector(".citation-box");
    if (oldCitation) oldCitation.remove();

    if (isUser || typeof rawText !== "string") {
        paragraphEl.textContent = rawText;
        return;
    }

    const parts = rawText.split(/\n\s*Sumber:\s*/i);
    paragraphEl.textContent = parts[0].trim();

    if (parts.length > 1 && parts[1].trim()) {
        const sources = parts[1]
            .split(",")
            .map(s => s.trim())
            .filter(Boolean);

        if (sources.length > 0) {
            const box = document.createElement("div");
            box.className = "citation-box";

            const label = document.createElement("span");
            label.className = "citation-label";
            label.textContent = "📚 Sumber Dokumen:";
            box.appendChild(label);

            sources.forEach(src => {
                const pill = document.createElement("button");
                pill.type = "button";
                pill.className = "citation-pill";
                pill.title = `Klik untuk membaca isi ${src}`;
                pill.textContent = `📄 ${src}`;
                pill.addEventListener("click", () => openDocModal(src));
                box.appendChild(pill);
            });

            contentEl.appendChild(box);
        }
    }
}

function addMessage(role, text, options = {}) {
    const isUser = role === "user";
    const isLoading = options.loading === true;

    const wrapper = document.createElement("div");
    wrapper.className = isUser
        ? "message user-message"
        : "message assistant-message";

    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.textContent = isUser ? "Mhs" : "🎓";

    const content = document.createElement("div");
    content.className = "message-content";

    const name = document.createElement("strong");
    name.textContent = isUser ? "Mahasiswa" : "Asisten Akademik UN PGRI Kediri";

    const paragraph = document.createElement("p");

    content.append(name, paragraph);

    if (isLoading) {
        paragraph.textContent = "Menelusuri dokumen panduan akademik...";
        paragraph.setAttribute("aria-live", "polite");
    } else {
        renderMessageBody(content, paragraph, text, isUser);
    }

    wrapper.append(avatar, content);
    elements.chatMessages.appendChild(wrapper);

    scrollChatToBottom();

    return {
        wrapper,
        paragraph,
        setText(value) {
            renderMessageBody(content, paragraph, value, isUser);
        },
        remove() {
            wrapper.remove();
        }
    };
}

function clearMessagesFromScreen() {
    elements.chatMessages.replaceChildren();
}

function loadChatHistories() {
    try {
        const savedHistories = JSON.parse(
            localStorage.getItem(CHAT_HISTORY_STORAGE_KEY) || "[]"
        );

        if (!Array.isArray(savedHistories)) {
            throw new Error("Format data riwayat chat tidak valid.");
        }

        return savedHistories.filter(chat =>
            chat &&
            typeof chat.id === "string" &&
            typeof chat.title === "string" &&
            Array.isArray(chat.messages)
        ).map(chat => ({
            ...chat,
            messages: chat.messages.filter(message =>
                message &&
                ["user", "assistant"].includes(message.role) &&
                typeof message.content === "string"
            )
        }));
    } catch (error) {
        showChatHistoryError("Riwayat chat tidak dapat dimuat.");
        console.error("Gagal memuat riwayat chat:", error);
        return [];
    }
}

function showChatHistoryError(message) {
    elements.chatHistoryStatus.textContent = message;
    elements.chatHistoryStatus.hidden = false;
}

function saveChatHistories() {
    renderChatHistory();
    try {
        localStorage.setItem(
            CHAT_HISTORY_STORAGE_KEY,
            JSON.stringify(chatHistories)
        );
        elements.chatHistoryStatus.textContent = "";
        elements.chatHistoryStatus.hidden = true;
    } catch (error) {
        showChatHistoryError("Riwayat chat gagal disimpan di browser.");
        console.error("Gagal menyimpan riwayat chat:", error);
    }
}

function createChatId() {
    return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getChatTitle(message) {
    const title = message.trim();
    return title.length > 36 ? `${title.slice(0, 36)}...` : title;
}

function renderChatHistory() {
    elements.chatHistoryList.replaceChildren();
    elements.chatHistoryEmpty.hidden = chatHistories.length > 0;

    chatHistories.forEach(chat => {
        const item = document.createElement("div");
        item.className = "chat-history-item";

        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "chat-history-open";
        openButton.classList.toggle("active", chat.id === activeChatId);
        openButton.textContent = chat.title;
        openButton.title = chat.title;
        openButton.addEventListener("click", () => openChat(chat.id));

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "chat-history-delete";
        deleteButton.textContent = "×";
        deleteButton.setAttribute("aria-label", `Hapus riwayat ${chat.title}`);
        deleteButton.addEventListener("click", () => deleteChat(chat.id));

        item.append(openButton, deleteButton);
        elements.chatHistoryList.appendChild(item);
    });
}

function ensureActiveChat(firstMessage) {
    let chat = chatHistories.find(item => item.id === activeChatId);

    if (!chat) {
        chat = {
            id: createChatId(),
            title: getChatTitle(firstMessage),
            updatedAt: new Date().toISOString(),
            messages: []
        };
        chatHistories.unshift(chat);
        activeChatId = chat.id;
    }

    return chat;
}

function moveChatToFront(chat) {
    chat.updatedAt = new Date().toISOString();
    chatHistories = [
        chat,
        ...chatHistories.filter(item => item.id !== chat.id)
    ];
}

function openChat(chatId) {
    if (isSending) return;

    const chat = chatHistories.find(item => item.id === chatId);
    if (!chat) return;

    activeChatId = chat.id;
    conversation = chat.messages.map(message => ({ ...message }));
    clearMessagesFromScreen();
    chat.messages.forEach(message => addMessage(message.role, message.content));
    elements.userInput.value = "";
    renderChatHistory();
}

function deleteChat(chatId) {
    if (isSending) return;

    chatHistories = chatHistories.filter(chat => chat.id !== chatId);
    if (activeChatId === chatId) {
        activeChatId = null;
        conversation = [];
        clearMessagesFromScreen();
        addMessage(
            "assistant",
            "Halo! Saya asisten akademik UN PGRI Kediri. Tanyakan seputar KRS, cuti, ujian, skripsi, atau beasiswa."
        );
    }
    saveChatHistories();
}

// ==========================================
// 5. MEMPERBARUI ANGKA DASHBOARD
// ==========================================

function updateDashboard() {
    const total = usage.inputTokens + usage.outputTokens;
    usage.totalTokens = total;

    elements.totalTokens.textContent = formatNumber(total);
    elements.inputTokens.textContent = formatNumber(usage.inputTokens);
    elements.outputTokens.textContent = formatNumber(usage.outputTokens);
    elements.totalRequests.textContent = formatNumber(usage.totalRequests);

    updateLimitDisplay();
    updateChart();
}

// ==========================================
// 6. INFORMASI LIMIT
// ==========================================

function updateLimitDisplay() {
    const limit = usage.tokenLimit;
    const total = usage.totalTokens;

    if (limit === null || limit <= 0) {
        elements.tokenUsageText.textContent = `${formatNumber(total)} / — token`;
        elements.tokenProgress.style.width = "0%";
        elements.tokenProgressTrack.setAttribute("aria-valuenow", "0");
        elements.usagePercentage.textContent = "Limit belum diketahui";
        elements.remainingTokens.textContent = "Menunggu data backend";
        elements.limitStatus.textContent = "Belum tersedia";
        return;
    }

    const percentage = Math.min(100, Math.round((total / limit) * 100));
    const remaining = Math.max(0, limit - total);

    elements.tokenUsageText.textContent = `${formatNumber(total)} / ${formatNumber(limit)} token`;
    elements.tokenProgress.style.width = `${percentage}%`;
    elements.tokenProgressTrack.setAttribute("aria-valuenow", String(percentage));
    elements.usagePercentage.textContent = `${percentage}% terpakai`;
    elements.remainingTokens.textContent = `${formatNumber(remaining)} token tersisa`;

    if (percentage >= 100) {
        elements.limitStatus.textContent = "Limit tercapai";
    } else if (percentage >= 80) {
        elements.limitStatus.textContent = "Hampir mencapai limit";
    } else {
        elements.limitStatus.textContent = "Dalam batas limit";
    }
}

// ==========================================
// 7. GRAFIK TOKEN MENGGUNAKAN CHART.JS
// ==========================================

function initializeChart() {
    if (!elements.tokenChart || typeof Chart === "undefined") {
        if (elements.chartMessage) {
            elements.chartMessage.textContent = "Library grafik belum tersedia.";
        }
        return;
    }

    const context = elements.tokenChart.getContext("2d");

    chartInstance = new Chart(context, {
        type: "bar",
        data: {
            labels: ["Input Token", "Output Token"],
            datasets: [{
                label: "Penggunaan Token",
                data: [0, 0],
                backgroundColor: ["#7c5cd6", "#b794f4"],
                borderRadius: 8
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false
        }
    });
}

function updateChart() {
    if (!chartInstance) return;

    chartInstance.data.datasets[0].data = [
        usage.inputTokens,
        usage.outputTokens
    ];
    chartInstance.update();
}

// ==========================================
// 8. MENGIRIM PESAN KE BACKEND
// ==========================================

async function sendMessage(message) {
    const cleanMessage = message.trim();

    if (!cleanMessage || isSending) return;

    isSending = true;
    elements.sendBtn.disabled = true;
    elements.userInput.disabled = true;

    addMessage("user", cleanMessage);

    conversation.push({
        role: "user",
        content: cleanMessage
    });
    const activeChat = ensureActiveChat(cleanMessage);
    activeChat.messages.push({ role: "user", content: cleanMessage });
    moveChatToFront(activeChat);
    saveChatHistories();

    const loadingMessage = addMessage("assistant", "", { loading: true });

    setConnectionStatus("Menghubungi backend...");

    try {
        const response = await fetch(CHAT_ENDPOINT, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                message: cleanMessage,
                messages: conversation
            })
        });

        const responseText = await response.text();
        let data;

        try {
            data = responseText ? JSON.parse(responseText) : {};
        } catch {
            if (!response.ok) {
                throw new Error(`Permintaan gagal (HTTP ${response.status})`);
            }

            throw new Error(
                "Backend tidak mengirim JSON. Pastikan server Node.js berjalan di http://localhost:3003."
            );
        }

        console.log("DATA DARI BACKEND:", data);

        if (!response.ok) {
            const message = data.detail
                ? `${data.error || "Permintaan gagal"} ${data.detail}`
                : data.error || `Permintaan gagal (HTTP ${response.status})`;
            throw new Error(message);
        }

        const reply = [data.reply, data.answer, data.content, data.message]
            .find(value => typeof value === "string" && value.trim());

        if (!reply) {
            throw new Error(
                "Backend tidak mengirim teks jawaban. Periksa log server Node.js."
            );
        }

        loadingMessage.setText(reply);
        renderRagInspector(cleanMessage, data.retrievedChunks || []);

        conversation.push({
            role: "assistant",
            content: reply
        });
        activeChat.messages.push({ role: "assistant", content: reply });
        moveChatToFront(activeChat);
        saveChatHistories();

        const tokenData = data.usage || {};
        const input = getNumber(tokenData.prompt_tokens ?? tokenData.input_tokens);
        const output = getNumber(tokenData.completion_tokens ?? tokenData.output_tokens);
        const total = getNumber(tokenData.total_tokens, input + output);

        usage.inputTokens += input;
        usage.outputTokens += output;
        usage.totalTokens = usage.inputTokens + usage.outputTokens;
        usage.totalRequests += 1;

        if (data.model && elements.modelName) {
            elements.modelName.textContent = data.model;
        }

        setConnectionStatus("Backend terhubung", true);
        updateDashboard();

    } catch (error) {
        const rawMessage = error && error.message ? error.message : "Terjadi kesalahan yang tidak diketahui.";
        const friendlyMessage = rawMessage.includes("Failed to fetch")
            ? "Server backend tidak dapat dijangkau. Pastikan Anda menjalankan backend dengan perintah npm start di folder proyek, lalu coba lagi."
            : rawMessage;

        loadingMessage.setText(`Maaf, pesan gagal diproses.\n${friendlyMessage}`);
        setConnectionStatus("Backend tidak aktif");
        console.error("Kesalahan chatbot:", error);
    } finally {
        isSending = false;
        elements.sendBtn.disabled = false;
        elements.userInput.disabled = false;
        elements.userInput.focus();
        scrollChatToBottom();
    }
}

// ==========================================
// 9. MENGAMBIL LIMIT DAN PENGGUNAAN BACKEND
// ==========================================

async function refreshUsage() {
    try {
        const response = await fetch(USAGE_ENDPOINT, {
            method: "GET",
            headers: { "Accept": "application/json" }
        });

        if (!response.ok) return;

        const data = await response.json();

        if (data.inputTokens !== undefined) usage.inputTokens = getNumber(data.inputTokens);
        if (data.outputTokens !== undefined) usage.outputTokens = getNumber(data.outputTokens);
        if (data.totalTokens !== undefined) usage.totalTokens = getNumber(data.totalTokens);
        if (data.totalRequests !== undefined) usage.totalRequests = getNumber(data.totalRequests);
        if (data.tokenLimit !== null && data.tokenLimit !== undefined) usage.tokenLimit = getNumber(data.tokenLimit);
        if (data.model && elements.modelName) elements.modelName.textContent = data.model;

        setConnectionStatus("Backend terhubung", true);
        updateDashboard();
    } catch (error) {
        console.info("Data limit belum tersedia dari backend:", error.message);
    }
}

// ==========================================
// 10. EVENT FORM CHAT & INISIALISASI
// ==========================================

elements.chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = elements.userInput.value.trim();
    if (!message || isSending) return;
    elements.userInput.value = "";
    await sendMessage(message);
});

elements.userInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        elements.chatForm.requestSubmit();
    }
});

function startNewChat() {
    if (isSending) return;
    activeChatId = null;
    conversation = [];
    clearMessagesFromScreen();
    addMessage("assistant", "Halo! Percakapan baru dimulai. Apa yang ingin Anda tanyakan seputar akademik?");
    elements.userInput.value = "";
    renderChatHistory();
    elements.userInput.focus();
}

function clearCurrentChat() {
    if (isSending) return;
    if (activeChatId) {
        deleteChat(activeChatId);
        return;
    }
    startNewChat();
}

elements.newChatBtn?.addEventListener("click", startNewChat);
elements.clearChatBtn?.addEventListener("click", clearCurrentChat);

function initializeApp() {
    chatHistories = loadChatHistories();
    renderChatHistory();
    initializeChart();
    updateDashboard();
    setConnectionStatus("Memeriksa backend");
    refreshUsage();
    console.info("Asisten Akademik frontend berhasil dimuat.");
}

initializeApp();

// ==========================================
// 11. INFO TEKNIS (TOMBOL BUKA/TUTUP) & CONTOH PERTANYAAN
// ==========================================

const techToggle = document.getElementById("techToggle");
const techToggleLabel = document.getElementById("techToggleLabel");
const techPanel = document.getElementById("techPanel");

techToggle?.addEventListener("click", () => {
    const willShow = techPanel.hidden;
    techPanel.hidden = !willShow;
    techToggle.setAttribute("aria-expanded", String(willShow));
    techToggleLabel.textContent = willShow ? "Sembunyikan Info Teknis" : "Info Teknis";

    if (willShow) {
        refreshUsage();
        if (chartInstance) chartInstance.resize();
        techPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
});

document.querySelectorAll(".suggestion-chip").forEach(chip => {
    chip.addEventListener("click", () => sendMessage(chip.dataset.question || ""));
});

// ==========================================
// 12. MODAL PRATINJAU DOKUMEN BASIS DATA INTERNAL
// ==========================================

const docModal = document.getElementById("docModal");
const docModalTitle = document.getElementById("docModalTitle");
const docModalFilename = document.getElementById("docModalFilename");
const docModalBody = document.getElementById("docModalBody");
const docModalClose = document.getElementById("docModalClose");
const docModalDoneBtn = document.getElementById("docModalDoneBtn");
const docModalAskBtn = document.getElementById("docModalAskBtn");
const openDocsNavBtn = document.getElementById("openDocsNavBtn");
// (tombol header dokumen digantikan tombol tema)

const DOC_META = {
    "01-registrasi-krs.md": {
        title: "DOK-01 · Panduan Registrasi dan KRS",
        sample: "Kapan jadwal pengisian KRS online?"
    },
    "02-cuti-dan-pengunduran-diri.md": {
        title: "DOK-02 · Peraturan Cuti Akademik dan Pengunduran Diri",
        sample: "Setelah berapa semester saya boleh mengajukan cuti?"
    },
    "03-ujian-dan-penilaian.md": {
        title: "DOK-03 · Ketentuan Ujian dan Penilaian",
        sample: "Berapa kehadiran minimal untuk ikut UAS?"
    },
    "04-skripsi-dan-beasiswa.md": {
        title: "DOK-04 · Panduan Skripsi dan Beasiswa",
        sample: "Apa saja syarat mengambil skripsi?"
    }
};

const docCache = new Map();
let activeDocName = "01-registrasi-krs.md";

function renderMarkdownToElement(container, markdownText) {
    container.replaceChildren();
    const lines = String(markdownText || "").split(/\r?\n/);
    let currentList = null;

    const flushList = () => {
        if (currentList) {
            container.appendChild(currentList);
            currentList = null;
        }
    };

    lines.forEach(rawLine => {
        const line = rawLine.trim();
        if (!line) {
            flushList();
            return;
        }

        if (line.startsWith("# ")) {
            flushList();
            const h1 = document.createElement("h1");
            h1.textContent = line.slice(2).trim();
            container.appendChild(h1);
        } else if (line.startsWith("## ")) {
            flushList();
            const h2 = document.createElement("h2");
            h2.textContent = line.slice(3).trim();
            container.appendChild(h2);
        } else if (line.startsWith("Sumber:")) {
            flushList();
            const meta = document.createElement("div");
            meta.className = "doc-meta-line";
            meta.textContent = line;
            container.appendChild(meta);
        } else if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
            if (!currentList) {
                currentList = document.createElement("ul");
            }
            const li = document.createElement("li");
            li.textContent = line.replace(/^([-*]|\d+\.)\s+/, "");
            currentList.appendChild(li);
        } else {
            flushList();
            const p = document.createElement("p");
            p.textContent = line;
            container.appendChild(p);
        }
    });

    flushList();
}

async function openDocModal(docName = "01-registrasi-krs.md") {
    if (!docModal) return;

    const cleanName = DOC_META[docName] ? docName : "01-registrasi-krs.md";
    activeDocName = cleanName;
    const meta = DOC_META[cleanName];

    docModal.hidden = false;
    docModalTitle.textContent = meta.title;
    docModalFilename.textContent = `data/docs/${cleanName}`;

    document.querySelectorAll(".doc-tab").forEach(tab => {
        tab.classList.toggle("active", tab.dataset.doc === cleanName);
    });

    if (docCache.has(cleanName)) {
        renderMarkdownToElement(docModalBody, docCache.get(cleanName));
        return;
    }

    docModalBody.textContent = "Memuat isi dokumen...";

    try {
        const res = await fetch(`${API_BASE_URL}/api/docs/${encodeURIComponent(cleanName)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        docCache.set(cleanName, data.content || "");
        renderMarkdownToElement(docModalBody, data.content || "");
    } catch (err) {
        docModalBody.textContent = `Gagal memuat dokumen (${err.message}). Pastikan server berjalan dengan perintah npm start.`;
    }
}

function closeDocModal() {
    if (!docModal) return;
    docModal.hidden = true;
}

document.querySelectorAll(".doc-pill, .doc-tab").forEach(btn => {
    btn.addEventListener("click", () => openDocModal(btn.dataset.doc));
});

openDocsNavBtn?.addEventListener("click", () => openDocModal("01-registrasi-krs.md"));
// (pemicu pratinjau dokumen lewat kartu DOK-01..04 dan badge sumber)
docModalClose?.addEventListener("click", closeDocModal);
docModalDoneBtn?.addEventListener("click", closeDocModal);

docModal?.addEventListener("click", event => {
    if (event.target === docModal) closeDocModal();
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape" && docModal && !docModal.hidden) {
        closeDocModal();
    }
});

// ==========================================
// 13. MODE TERANG / GELAP
// ==========================================

const themeToggle = document.getElementById("themeToggle");
const themeIcon = document.getElementById("themeIcon");
const themeLabel = document.getElementById("themeLabel");
const THEME_STORAGE_KEY = "akademik-theme";

function applyTheme(theme) {
    const isDark = theme === "dark";

    if (isDark) {
        document.documentElement.setAttribute("data-theme", "dark");
    } else {
        document.documentElement.removeAttribute("data-theme");
    }

    if (themeToggle) themeToggle.setAttribute("aria-pressed", String(isDark));
    if (themeIcon) themeIcon.textContent = isDark ? "☀️" : "🌙";
    if (themeLabel) themeLabel.textContent = isDark ? "Mode Terang" : "Mode Gelap";

    // Perbarui warna grafik token agar kontras di kedua tema
    if (chartInstance) {
        const textColor = isDark ? "#d6cdee" : "#5a4d78";
        const gridColor = isDark ? "rgba(169, 159, 199, 0.18)" : "rgba(122, 111, 148, 0.15)";
        chartInstance.options.scales = {
            x: { ticks: { color: textColor }, grid: { color: gridColor } },
            y: { ticks: { color: textColor }, grid: { color: gridColor } }
        };
        chartInstance.options.plugins = {
            ...(chartInstance.options.plugins || {}),
            legend: { labels: { color: textColor } }
        };
        chartInstance.update();
    }
}

function getSavedTheme() {
    try {
        return localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
    } catch {
        return "light";
    }
}

themeToggle?.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
        /* abaikan jika penyimpanan browser tidak tersedia */
    }
});

applyTheme(getSavedTheme());

// ==========================================
// 12b. PENUTUP MODAL DOKUMEN
// ==========================================

docModalAskBtn?.addEventListener("click", () => {
    const sample = DOC_META[activeDocName]?.sample || "Kapan jadwal pengisian KRS online?";
    closeDocModal();
    sendMessage(sample);
});


// ==========================================
// 14. ANALISIS RAG: ALUR & KONTEKS + EVALUASI KINERJA
// ==========================================

const ragLabToggle = document.getElementById("ragLabToggle");
const ragLabToggleLabel = document.getElementById("ragLabToggleLabel");
const ragLabPanel = document.getElementById("ragLabPanel");
const ragIndexInfo = document.getElementById("ragIndexInfo");
const ragEmbedInfo = document.getElementById("ragEmbedInfo");
const inspectorQueryText = document.getElementById("inspectorQueryText");
const inspectorChunkBadge = document.getElementById("inspectorChunkBadge");
const inspectorChunksGrid = document.getElementById("inspectorChunksGrid");
const evalMetricsEl = document.getElementById("evalMetrics");
const evalMetaEl = document.getElementById("evalMeta");
const evalTableBody = document.getElementById("evalTableBody");
const evalCountBadge = document.getElementById("evalCountBadge");

function ragPercent(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "—";
    const pct = value * 100;
    const text = Number.isInteger(pct) ? String(pct) : pct.toFixed(1).replace(".", ",");
    return `${text}%`;
}

function ragSeconds(ms) {
    return typeof ms === "number" && Number.isFinite(ms) ? `${(ms / 1000).toFixed(1).replace(".", ",")} dtk` : "—";
}

// ---------- Tab 1: Alur & Konteks ----------

function renderRagInspector(question, chunks) {
    if (!inspectorChunksGrid) return;
    inspectorChunksGrid.replaceChildren();

    if (inspectorQueryText) {
        inspectorQueryText.textContent = `Pertanyaan terakhir: "${question}"`;
    }

    if (!Array.isArray(chunks) || chunks.length === 0) {
        if (inspectorChunkBadge) inspectorChunkBadge.textContent = "0 chunk";
        const msg = document.createElement("p");
        msg.className = "empty-inspector-msg";
        msg.textContent = "Tidak ada chunk konteks yang dikembalikan untuk pertanyaan ini.";
        inspectorChunksGrid.appendChild(msg);
        return;
    }

    if (inspectorChunkBadge) inspectorChunkBadge.textContent = `${chunks.length} chunk diambil`;

    chunks.forEach((c, idx) => {
        const card = document.createElement("div");
        card.className = "chunk-card";

        const header = document.createElement("div");
        header.className = "chunk-card-header";

        const rank = document.createElement("span");
        rank.className = "chunk-rank";
        rank.textContent = `Top #${idx + 1}`;

        const docBtn = document.createElement("button");
        docBtn.type = "button";
        docBtn.className = "citation-pill";
        docBtn.title = "Klik untuk membaca dokumen sumber";
        docBtn.textContent = `📄 ${c.source}${c.heading ? ` · ${c.heading}` : ""}`;
        docBtn.addEventListener("click", () => openDocModal(c.source));

        const scores = document.createElement("span");
        scores.className = "chunk-scores";
        const vec = typeof c.vectorScore === "number" ? c.vectorScore.toFixed(3) : "—";
        const rrf = typeof c.score === "number" ? c.score.toFixed(4) : "—";
        scores.textContent = `Cosine ${vec} · RRF ${rrf}`;

        header.append(rank, docBtn, scores);

        const body = document.createElement("div");
        body.className = "chunk-text";
        body.textContent = c.text || "";

        card.append(header, body);
        inspectorChunksGrid.appendChild(card);
    });
}

// ---------- Tab 2: Evaluasi Kinerja ----------

function computeAnswerMetrics(items) {
    const list = Array.isArray(items) ? items : [];
    const answerable = list.filter(i => !i.shouldRefuse && i.verdict && !i.verdict.error);
    const refusals = list.filter(i => i.shouldRefuse && i.verdict && !i.verdict.error);
    const latencies = list
        .map(i => i.latency)
        .filter(n => typeof n === "number")
        .sort((a, b) => a - b);

    const ratio = (arr, test) => (arr.length ? arr.filter(test).length / arr.length : null);
    const at = q => (latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] : null);

    return {
        total: list.length,
        answerableCount: answerable.length,
        refusalCount: refusals.length,
        correctness: ratio(answerable, i => i.verdict.correctness === 1),
        faithfulness: ratio(answerable, i => i.verdict.faithfulness === 1),
        refusal: ratio(refusals, i => i.verdict.refused === true),
        p50: at(0.5),
        p95: at(0.95)
    };
}

function evalStatus(item) {
    if (!item || !item.verdict || item.verdict.error) return { text: "—", cls: "" };
    if (item.shouldRefuse) {
        return item.verdict.refused === true
            ? { text: "🚫 Ditolak tepat", cls: "refuse" }
            : { text: "⚠️ Gagal menolak", cls: "fail" };
    }
    return item.verdict.correctness === 1 && item.verdict.faithfulness === 1
        ? { text: "✅ Valid & setia", cls: "pass" }
        : { text: "⚠️ Perlu cek", cls: "fail" };
}

function buildMetricCard({ icon, title, value, note, before }) {
    const card = document.createElement("article");
    card.className = "stat-card";

    const heading = document.createElement("div");
    heading.className = "stat-heading";
    const t = document.createElement("span");
    t.textContent = title;
    const i = document.createElement("span");
    i.setAttribute("aria-hidden", "true");
    i.textContent = icon;
    heading.append(t, i);

    const h3 = document.createElement("h3");
    h3.textContent = value;
    if (before) {
        const sub = document.createElement("small");
        sub.className = "stat-sub";
        sub.textContent = `Sebelum: ${before}`;
        h3.appendChild(sub);
    }

    const p = document.createElement("p");
    p.textContent = note;

    card.append(heading, h3, p);
    return card;
}

function renderEvalMetrics(data) {
    if (!evalMetricsEl) return;
    evalMetricsEl.replaceChildren();

    const now = computeAnswerMetrics(data.results);
    const before = data.baseline && data.baseline.length ? computeAnswerMetrics(data.baseline) : null;
    const r = data.retrieval;

    const cards = [];

    if (r) {
        cards.push({
            icon: "🎯",
            title: `Hit rate @${r.k}`,
            value: ragPercent(r.hitRate),
            note: `${r.hits} dari ${r.total} pertanyaan: dokumen yang benar masuk Top-${r.k}`
        });
        cards.push({
            icon: "🥇",
            title: `MRR @${r.k}`,
            value: r.mrr.toFixed(3).replace(".", ","),
            note: "Mendekati 1 berarti dokumen benar hampir selalu di urutan pertama"
        });
    }

    cards.push({
        icon: "✅",
        title: "Correctness",
        value: ragPercent(now.correctness),
        before: before ? ragPercent(before.correctness) : null,
        note: `Kesesuaian jawaban dengan referensi (${now.answerableCount} pertanyaan)`
    });
    cards.push({
        icon: "🛡️",
        title: "Faithfulness",
        value: ragPercent(now.faithfulness),
        before: before ? ragPercent(before.faithfulness) : null,
        note: "Jawaban hanya berisi hal yang didukung dokumen (anti-halusinasi)"
    });
    cards.push({
        icon: "🚫",
        title: "Refusal accuracy",
        value: ragPercent(now.refusal),
        before: before ? ragPercent(before.refusal) : null,
        note: `Menolak pertanyaan di luar dokumen (${now.refusalCount} pertanyaan)`
    });
    cards.push({
        icon: "⏱️",
        title: "Latensi p95",
        value: ragSeconds(now.p95),
        before: before ? ragSeconds(before.p95) : null,
        note: `Median (p50): ${ragSeconds(now.p50)} · target awal di bawah 5 dtk`
    });

    cards.forEach(c => evalMetricsEl.appendChild(buildMetricCard(c)));

    if (evalMetaEl) {
        const when = r && r.updatedAt ? new Date(r.updatedAt).toLocaleString("id-ID") : null;
        evalMetaEl.textContent = when
            ? `Retrieval terakhir dievaluasi: ${when}. Metrik jawaban dibaca dari data/eval-results.json.`
            : "Jalankan npm run eval untuk menampilkan Hit rate dan MRR.";
    }
}

function renderEvalTable(data) {
    if (!evalTableBody) return;
    evalTableBody.replaceChildren();

    const items = Array.isArray(data.results) ? data.results : [];
    const baseline = new Map((data.baseline || []).map(b => [b.question, b]));

    if (evalCountBadge) evalCountBadge.textContent = `${items.length} pertanyaan`;

    if (items.length === 0) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 6;
        td.textContent = "Belum ada hasil evaluasi. Jalankan npm run eval:answers.";
        tr.appendChild(td);
        evalTableBody.appendChild(tr);
        return;
    }

    const badge = status => {
        const span = document.createElement("span");
        span.className = `eval-badge ${status.cls}`.trim();
        span.textContent = status.text;
        return span;
    };

    items.forEach((item, index) => {
        const tr = document.createElement("tr");

        const tdNo = document.createElement("td");
        tdNo.textContent = String(index + 1);

        const tdQ = document.createElement("td");
        const q = document.createElement("strong");
        q.textContent = item.question || "";
        tdQ.appendChild(q);

        const tdA = document.createElement("td");
        tdA.textContent = item.answer || "";

        const tdBefore = document.createElement("td");
        const base = baseline.get(item.question);
        tdBefore.appendChild(base ? badge(evalStatus(base)) : document.createTextNode("—"));

        const tdAfter = document.createElement("td");
        const afterBadge = badge(evalStatus(item));
        if (item.verdict && item.verdict.reason) afterBadge.title = item.verdict.reason;
        tdAfter.appendChild(afterBadge);

        const tdLat = document.createElement("td");
        tdLat.textContent = ragSeconds(item.latency);

        tr.append(tdNo, tdQ, tdA, tdBefore, tdAfter, tdLat);
        evalTableBody.appendChild(tr);
    });
}

async function loadRagLab() {
    try {
        const res = await fetch(`${API_BASE_URL}/api/eval`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (data.index) {
            if (ragIndexInfo) {
                ragIndexInfo.textContent = `Index saat ini: ${data.index.docCount} dokumen · ${data.index.chunkCount} chunk. Alur ini dijalankan oleh rag.js dan server.js.`;
            }
            if (ragEmbedInfo && data.index.embedModel) {
                ragEmbedInfo.textContent = data.index.embedModel;
            }
        }

        renderEvalMetrics(data);
        renderEvalTable(data);
    } catch (err) {
        const message = `Gagal memuat data evaluasi (${err.message}). Pastikan server berjalan dengan npm start.`;
        if (evalMetricsEl) {
            evalMetricsEl.replaceChildren();
            const p = document.createElement("p");
            p.className = "empty-inspector-msg";
            p.textContent = message;
            evalMetricsEl.appendChild(p);
        }
        if (evalTableBody) {
            evalTableBody.replaceChildren();
            const tr = document.createElement("tr");
            const td = document.createElement("td");
            td.colSpan = 6;
            td.textContent = message;
            tr.appendChild(td);
            evalTableBody.appendChild(tr);
        }
    }
}

function showRagTab(name) {
    document.querySelectorAll(".rag-tab").forEach(tab => {
        tab.classList.toggle("active", tab.dataset.tab === name);
    });
    ["flow", "eval"].forEach(key => {
        const view = document.getElementById(`ragView-${key}`);
        if (view) view.hidden = key !== name;
    });
}

document.querySelectorAll(".rag-tab").forEach(tab => {
    tab.addEventListener("click", () => showRagTab(tab.dataset.tab));
});

ragLabToggle?.addEventListener("click", () => {
    if (!ragLabPanel) return;
    const willShow = ragLabPanel.hidden;
    ragLabPanel.hidden = !willShow;
    ragLabToggle.setAttribute("aria-expanded", String(willShow));
    ragLabToggleLabel.textContent = willShow ? "Tutup Analisis RAG" : "Analisis RAG";

    if (willShow) {
        loadRagLab();
        ragLabPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
});
