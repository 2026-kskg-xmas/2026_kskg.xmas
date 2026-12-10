// === 1. 引入 Firebase SDK（使用 v11 模組化 CDN） ===
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-analytics.js";
import {
    getFirestore,
    collection,
    addDoc,
    getDocs,
    query,
    orderBy,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

// 你的 Firebase 網頁應用程式設定（kskg-xmas）
const firebaseConfig = {
    apiKey: "AIzaSyBlmuvt0HNHIpHEZY_w3SUrf91-7ap2_Wg",
    authDomain: "kskg-xmas.firebaseapp.com",
    projectId: "kskg-xmas",
    storageBucket: "kskg-xmas.firebasestorage.app",
    messagingSenderId: "458088432186",
    appId: "1:458088432186:web:96a60b0f3ae3810489ab03",
    measurementId: "G-15R6388KW6"
};

// 初始化 Firebase 與 Analytics
const app = initializeApp(firebaseConfig);
try {
    getAnalytics(app);
} catch (err) {
    // 若瀏覽器阻擋分析腳本，不影響核心留言板運作
}

const db = getFirestore(app);
const wishesCollection = collection(db, "wishes");

// === 2. 狀態變數設定 ===
const WISH_PREFIX = "我希望";       // 固定祈福開頭
const ITEMS_PER_PAGE = 6;         // 每頁顯示 6 張紙卡（2 條長線 × 每條 3 張）
const SUBMIT_COOLDOWN_MS = 30000; // 送出冷卻時間：30 秒（防手滑連點與連續灌水）
const COOLDOWN_STORAGE_KEY = "kskg_xmas_last_wish_time";

let wishes = [];
let currentPage = 1;
let searchKeyword = "";
let isSubmitting = false;

// === 3. 取得 DOM 元素 ===
const wishLinesContainer = document.getElementById('wish-lines-container');
const paginationBar = document.getElementById('pagination-bar');
const searchInput = document.getElementById('search-input');

const openWriteBtn = document.getElementById('open-write-btn');
const closeWriteBtn = document.getElementById('close-write-btn');
const writeModal = document.getElementById('write-modal');
const wishForm = document.getElementById('wish-form');
const wishAuthorInput = document.getElementById('wish-author-input');
const wishContentInput = document.getElementById('wish-content-input');
const submitWishBtn = wishForm.querySelector('button[type="submit"]');

// === 4. 文字、冷卻與排序小工具 ===
function normalizeWishContent(rawText) {
    let cleaned = (rawText || "").trim();
    while (cleaned.startsWith(WISH_PREFIX)) {
        cleaned = cleaned.slice(WISH_PREFIX.length).trimStart();
    }
    if (!cleaned) return "";
    return `${WISH_PREFIX}${cleaned}`;
}

function toMillis(ts) {
    if (!ts) return 0;
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.seconds === "number") return ts.seconds * 1000;
    return Number(ts) || 0;
}

function getRemainingCooldownSeconds() {
    try {
        const lastSent = Number(localStorage.getItem(COOLDOWN_STORAGE_KEY) || 0);
        const elapsed = Date.now() - lastSent;
        if (elapsed > 0 && elapsed < SUBMIT_COOLDOWN_MS) {
            return Math.ceil((SUBMIT_COOLDOWN_MS - elapsed) / 1000);
        }
    } catch (err) {
        // 若瀏覽器停用 localStorage，略過本地冷卻紀錄
    }
    return 0;
}

function markWishSubmittedNow() {
    try {
        localStorage.setItem(COOLDOWN_STORAGE_KEY, String(Date.now()));
    } catch (err) {
        // 忽略儲存限制錯誤
    }
}

// 排序：若在後台將 pinned 設為 true，卡片會自動排在最上方
function sortWishes(list) {
    return [...list].sort((a, b) => {
        const aPinned = Boolean(a.pinned);
        const bPinned = Boolean(b.pinned);
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;
        if (aPinned && bPinned) {
            return toMillis(b.pinnedAt) - toMillis(a.pinnedAt);
        }
        return toMillis(b.createdAt) - toMillis(a.createdAt);
    });
}

// === 5. 按需讀取雲端資料庫（使用 getDocs 節省每日讀取額度） ===
const wishesQuery = query(wishesCollection, orderBy("createdAt", "desc"));

async function loadWishes() {
    try {
        const snapshot = await getDocs(wishesQuery);
        const rawList = snapshot.docs.map(docSnap => ({
            id: docSnap.id,
            ...docSnap.data()
        }));
        wishes = sortWishes(rawList);
        renderApp();
    } catch (error) {
        console.error("讀取雲端願望失敗：", error);
        wishLinesContainer.innerHTML = `<p class="empty-message">⚠️ 星光資料庫今日造訪人數已達上限，將於每日下午 4 點（台灣時間）自動恢復，請稍後再來！</p>`;
    }
}

loadWishes();

// === 6. 核心畫面渲染函式 ===
function renderApp() {
    const filteredWishes = wishes.filter(wish => {
        const keyword = searchKeyword.toLowerCase();
        const content = (wish.content || "").toLowerCase();
        const author = (wish.author || "").toLowerCase();
        return content.includes(keyword) || author.includes(keyword);
    });

    const totalPages = Math.ceil(filteredWishes.length / ITEMS_PER_PAGE) || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const currentWishes = filteredWishes.slice(startIndex, startIndex + ITEMS_PER_PAGE);

    renderWishLines(currentWishes);
    renderPagination(totalPages, filteredWishes.length);
}

function renderWishLines(items) {
    wishLinesContainer.innerHTML = "";

    if (items.length === 0) {
        wishLinesContainer.innerHTML = `<p class="empty-message">✨ 這片星空中暫時找不到相關的願望，快來掛上第一張吧！</p>`;
        return;
    }

    const rows = [
        items.slice(0, 3),
        items.slice(3, 6)
    ];

    rows.forEach((rowItems, rowIndex) => {
        if (rowItems.length === 0) return;

        const ropeRow = document.createElement('section');
        ropeRow.className = 'rope-row';

        const ropeLine = document.createElement('div');
        ropeLine.className = 'rope-line';
        ropeRow.appendChild(ropeLine);

        const cardsWrapper = document.createElement('div');
        cardsWrapper.className = 'cards-wrapper';

        rowItems.forEach((wish, cardIndex) => {
            const card = document.createElement('article');
            const tiltClass = (rowIndex + cardIndex) % 2 === 0 ? 'tilt-left' : 'tilt-right';
            const pinnedClass = wish.pinned ? 'pinned-card' : '';
            card.className = `paper-card ${tiltClass} ${pinnedClass}`.trim();

            const normalizedContent = normalizeWishContent(wish.content || "");
            const safeContent = escapeHTML(normalizedContent);
            const safeAuthor = escapeHTML(wish.author || "匿名星光");

            const pinnedBadgeHTML = wish.pinned
                ? `<span class="pinned-badge">📌 置頂願望</span>`
                : "";

            card.innerHTML = `
                <div class="wooden-clip"></div>
                <div>
                    ${pinnedBadgeHTML}
                    <p class="wish-content">${safeContent}</p>
                </div>
                <span class="wish-author">— ${safeAuthor}</span>
            `;

            cardsWrapper.appendChild(card);
        });

        ropeRow.appendChild(cardsWrapper);
        wishLinesContainer.appendChild(ropeRow);
    });
}

function renderPagination(totalPages, totalItems) {
    paginationBar.innerHTML = "";
    if (totalItems === 0) return;

    const prevBtn = document.createElement('button');
    prevBtn.className = 'page-btn';
    prevBtn.innerHTML = '&lt;';
    prevBtn.disabled = currentPage === 1;
    prevBtn.addEventListener('click', () => {
        currentPage--;
        renderApp();
    });
    paginationBar.appendChild(prevBtn);

    for (let i = 1; i <= totalPages; i++) {
        const pageBtn = document.createElement('button');
        pageBtn.className = `page-btn ${i === currentPage ? 'active' : ''}`;
        pageBtn.textContent = i;
        pageBtn.addEventListener('click', () => {
            currentPage = i;
            renderApp();
        });
        paginationBar.appendChild(pageBtn);
    }

    const nextBtn = document.createElement('button');
    nextBtn.className = 'page-btn';
    nextBtn.innerHTML = '&gt;';
    nextBtn.disabled = currentPage === totalPages;
    nextBtn.addEventListener('click', () => {
        currentPage++;
        renderApp();
    });
    paginationBar.appendChild(nextBtn);
}

// === 7. 搜尋與新增願望 ===
searchInput.addEventListener('input', (e) => {
    searchKeyword = e.target.value.trim();
    currentPage = 1;
    renderApp();
});

openWriteBtn.addEventListener('click', () => {
    wishForm.reset();
    writeModal.classList.remove('hidden');
    wishContentInput.focus();
});

closeWriteBtn.addEventListener('click', () => {
    writeModal.classList.add('hidden');
});

wishForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const remainingSec = getRemainingCooldownSeconds();
    if (remainingSec > 0) {
        alert(`剛送出過願望囉！請等 ${remainingSec} 秒後再掛上新的星星。`);
        return;
    }

    const author = wishAuthorInput.value.trim() || "匿名星光";
    const finalContent = normalizeWishContent(wishContentInput.value);
    if (!finalContent || finalContent === WISH_PREFIX) {
        alert("請輸入你想許下的願望內容！");
        return;
    }

    isSubmitting = true;
    const originalBtnText = submitWishBtn.textContent;
    submitWishBtn.disabled = true;
    submitWishBtn.textContent = "正在掛上星空...";

    try {
        await addDoc(wishesCollection, {
            author: author,
            content: finalContent,
            pinned: false,
            pinnedAt: null,
            createdAt: serverTimestamp()
        });

        markWishSubmittedNow();
        searchKeyword = "";
        searchInput.value = "";
        currentPage = 1;
        writeModal.classList.add('hidden');

        // 送出後重新抓取一次最新願望清單
        await loadWishes();
    } catch (err) {
        alert("送出願望時發生錯誤（可能已達今日上限或網路不穩），請稍後再試。");
        console.error(err);
    } finally {
        isSubmitting = false;
        submitWishBtn.disabled = false;
        submitWishBtn.textContent = originalBtnText;
    }
});

// 點擊彈窗外部關閉
writeModal.addEventListener('click', (e) => {
    if (e.target === writeModal) {
        writeModal.classList.add('hidden');
    }
});

function escapeHTML(str) {
    return str.replace(/[&<>"']/g, function(match) {
        const escapeMap = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        };
        return escapeMap[match];
    });
}
