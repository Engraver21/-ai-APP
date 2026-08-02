/*
 * 知识点记忆助手（安卓版） - 界面与应用逻辑
 */
"use strict";

(function () {
    var KM = window.KM;
    var DB_KEY = "km_state_v1";

    // ---------- 状态 ----------
    var state = load();
    var session = {
        active: false,
        newQ: [],
        reviewQ: [],
        relearn: {},
        done: 0,
        total: 0,
        current: null,
        flipped: false
    };
    var curTab = "today";
    var selectedIds = {};

    function load() {
        var base = {
            cards: [],
            categories: [],
            daily: {},
            checkins: [],
            settings: { dailyNew: 20, dailyReview: 100, studyCategory: "" },
            account: { server: "", username: "", token: "", lastSync: "" },
            meta: { deleted: [] }
        };
        try {
            var raw = localStorage.getItem(DB_KEY);
            if (raw) {
                var d = JSON.parse(raw);
                for (var k in base) {
                    if (d[k] !== undefined) {
                        base[k] = d[k];
                    }
                }
            }
        } catch (e) { /* 首次使用 */ }
        KM.normalizeCards(base.cards);
        return base;
    }

    function save() {
        try {
            localStorage.setItem(DB_KEY, JSON.stringify(state));
        } catch (e) { /* 存储失败忽略 */ }
    }

    function $(id) {
        return document.getElementById(id);
    }

    function esc(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function catOptions(selected) {
        var opts = ["全部"];
        state.categories.forEach(function (c) {
            opts.push(c);
        });
        if (state.cards.some(function (c) { return !c.category; })) {
            opts.push("未分类");
        }
        var html = "";
        opts.forEach(function (o) {
            html += '<option value="' + esc(o) + '"' + (o === selected ? " selected" : "") + ">" + esc(o) + "</option>";
        });
        return html;
    }

    function curCategory() {
        var c = state.settings.studyCategory || "全部";
        return c === "全部" ? "" : c;
    }

    // ---------- 页签 ----------
    function switchTab(tab) {
        curTab = tab;
        document.querySelectorAll(".screen").forEach(function (s) {
            s.classList.remove("active");
        });
        $("screen-" + tab).classList.add("active");
        document.querySelectorAll("#tabbar button").forEach(function (b) {
            b.classList.toggle("active", b.dataset.tab === tab);
        });
        var titles = {
            today: "今日学习",
            manage: "知识点管理",
            grab: "知识点抓取",
            stats: "学习统计",
            sync: "账号同步",
            settings: "设置"
        };
        $("pageTitle").textContent = titles[tab];
        if (tab === "today") renderToday();
        if (tab === "manage") renderManage();
        if (tab === "grab") { /* 抓取页由 grabber.js 自管理 */ }
        if (tab === "stats") renderStats();
        if (tab === "sync") updateSyncUI();
        if (tab === "settings") loadSettings();
    }

    // ---------- 供抓取页调用的知识库接口 ----------
    window.KM.addCards = function (rows, category) {
        var added = 0;
        var skipped = 0;
        var seen = {};
        state.cards.forEach(function (c) {
            seen[String(c.front || "").trim().toLowerCase()] = true;
        });
        (rows || []).forEach(function (r) {
            if (!r || r.length < 1) return;
            var front = String(r[0] || "").trim();
            var back = String(r[1] || "").trim();
            if (!front && !back) return;
            var key = front.toLowerCase();
            if (seen[key]) {
                skipped++;
                return;
            }
            seen[key] = true;
            state.cards.push(KM.createCard(front, back, category || ""));
            added++;
        });
        if (added > 0) {
            save();
            if (curTab === "manage") renderCardList();
            autoSync();
        }
        return { added: added, skipped: skipped };
    };

    window.KM.getCategories = function () {
        return state.categories.slice();
    };

    // ---------- 今日 ----------
    function renderToday() {
        $("todayCat").innerHTML = catOptions(state.settings.studyCategory || "全部");
        $("todayNew").value = state.settings.dailyNew || 20;
        var r = KM.todayRemaining(state.cards, state.daily, state.settings, curCategory());
        $("stNew").textContent = r.newDue;
        $("stReview").textContent = r.reviewDue;
        var log = state.daily[KM.todayISO()] || {};
        $("stDone").textContent = (log.new || 0) + (log.review || 0);
        updateCheckinUI();
    }

    function updateCheckinUI() {
        var today = KM.todayISO();
        var checked = state.checkins.indexOf(today) >= 0;
        var btn = $("btnCheckin");
        btn.textContent = checked ? "今日已打卡 ✓" : "今日打卡";
        btn.className = "btn " + (checked ? "secondary" : "green");
        btn.style.flex = "1";
        $("streakText").textContent = "已连续打卡 " + KM.calcStreak(state.checkins, today) + " 天";
    }

    function doCheckin() {
        var today = KM.todayISO();
        if (state.checkins.indexOf(today) >= 0) {
            alert("今天已经打过卡啦，明天继续！");
            return;
        }
        var r = KM.todayRemaining(state.cards, state.daily, state.settings, curCategory());
        if (!KM.targetMet(state.cards, state.daily, state.settings, curCategory())) {
            if (!confirm("今日任务还未全部完成（还剩新学 " + r.newDue + " 条、复习 " + r.reviewDue + " 条）。\n确定现在就打卡吗？")) {
                return;
            }
        }
        state.checkins.push(today);
        save();
        updateCheckinUI();
        alert("打卡成功！已连续打卡 " + KM.calcStreak(state.checkins, today) + " 天，继续坚持！");
    }

    // ---------- 学习 ----------
    function startSession() {
        var today = KM.todayISO();
        var log = state.daily[today] || {};
        var remainingNew = Math.max(0, (state.settings.dailyNew || 20) - (log.new || 0));
        var cat = curCategory();
        var poolNew = state.cards.filter(function (c) {
            return c.status === "new" && KM.inCategory(c, cat);
        });
        var newQ = shuffle(poolNew).slice(0, remainingNew);
        var reviewQ = shuffle(state.cards.filter(function (c) {
            return (c.status === "learning" || c.status === "review") &&
                (c.due || today) <= today && c.last !== today && KM.inCategory(c, cat);
        }));
        session.queue = reviewQ.concat(newQ);
        session.repeats = {};
        session.done = 0;
        session.total = session.queue.length;
        if (session.total === 0) {
            var label = curCategory() || "全部";
            if (label === "全部") {
                alert("今天的任务已经全部完成，可以去做点别的啦！");
            } else {
                alert("「" + label + "」分类今天没有需要学习的内容，换一个分类试试吧。");
            }
            return;
        }
        session.active = true;
        session._advancing = false;
        $("studyOverlay").classList.remove("hidden");
        nextCard();
    }

    function shuffle(arr) {
        var a = arr.slice();
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = a[i];
            a[i] = a[j];
            a[j] = t;
        }
        return a;
    }

    function nextCard() {
        if (session.queue.length === 0) {
            endSession(true);
            return;
        }
        session.current = session.queue.shift();
        session.flipped = false;
        session._advancing = false;
        var c = session.current;
        $("cardCat").textContent = c.category || "";
        $("cardText").textContent = c.front || "";
        fitCardFont();
        $("cardMeta").textContent = cardMetaText(c);
        $("ratingRow").classList.remove("hidden");
        enableRatings(true);
        $("flipHint").textContent = "直接选择记忆程度，或点卡片先看答案";
        updateStudyProgress();
    }

    function enableRatings(on) {
        var btns = document.querySelectorAll("#ratingRow button");
        for (var i = 0; i < btns.length; i++) {
            btns[i].disabled = !on;
        }
        var row = $("ratingRow");
        if (row) row.classList.toggle("disabled", !on);
    }

    function cardMetaText(c) {
        if (!c.last) return "";
        var t = Math.max(0, Math.floor((Date.now() - new Date(c.last + "T00:00:00")) / 86400000));
        var s = Math.max(1, c.interval || 1);
        var r = Math.round(KM.fsrsRetention(t, s) * 100);
        return "上次复习 " + t + " 天前 · 预计保持率 " + r + "%";
    }

    function fitCardFont() {
        var el = $("cardText");
        var n = el.textContent.length;
        var size;
        if (n <= 24) size = 26;
        else if (n <= 60) size = 22;
        else if (n <= 160) size = 18;
        else size = 15;
        el.style.fontSize = size + "px";
    }

    function flipCard() {
        if (!session.active || !session.current || session.flipped) return;
        session.flipped = true;
        var c = session.current;
        $("cardText").textContent = c.back || "（未填写答案）";
        fitCardFont();
        $("flipHint").textContent = "还记得吗？选择你的记忆程度";
    }

    // 不熟程度 → 过多少张卡片后再现（最多重学几次）
    var SHOW_AGAIN = {
        0: { off: 3, max: 2 },   // 忘记：3 张后再现，最多 2 次
        1: { off: 6, max: 1 },   // 模糊：6 张后再现，最多 1 次
        2: { off: 10, max: 1 }   // 认识：10 张后再现，最多 1 次
    };

    function rateCard(rating) {
        if (!session.active || !session.current || session._advancing) return;
        var card = session.current;
        var wasNew = card.status === "new";
        KM.applyRating(card, rating);
        var today = KM.todayISO();
        var log = state.daily[today] || { new: 0, review: 0, forgot: 0 };
        if (wasNew) log.new += 1;
        log.review += 1;
        if (rating === 0) log.forgot += 1;
        state.daily[today] = log;
        session.done += 1;
        save();

        if (rating === 3) {
            // 记住：不显示答案，直接下一张
            nextCard();
            return;
        }

        // 忘记 / 模糊 / 认识：显示答案
        if (!session.flipped) {
            session.flipped = true;
            $("cardText").textContent = card.back || "（未填写答案）";
            fitCardFont();
        }
        $("flipHint").textContent = "即将自动进入下一张…";
        session._advancing = true;
        enableRatings(false);

        var spec = SHOW_AGAIN[rating] || { off: 6, max: 1 };
        var repeats = (session.repeats[card.uuid] || 0) + 1;
        session.repeats[card.uuid] = repeats;
        if (repeats <= spec.max) {
            var pos = Math.min(spec.off, session.queue.length);
            session.queue.splice(pos, 0, card);
        } else {
            // 重复太多次，放到明天复习，避免无限循环
            var d = new Date();
            d.setDate(d.getDate() + 1);
            card.due = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
            save();
        }
        session._timer = setTimeout(function () {
            session._timer = null;
            nextCard();
        }, 1600);
    }

    function pad(n) {
        return n < 10 ? "0" + n : "" + n;
    }

    function updateStudyProgress() {
        var left = session.queue.length;
        $("studyInfo").textContent = "当前分类：" + (curCategory() || "全部") + " · 剩余 " + left + " 张";
        $("studyProgress").textContent = session.done + "/" + session.total;
        var pct = session.total > 0 ? Math.min(100, Math.round(session.done / session.total * 100)) : 0;
        $("studyFill").style.width = pct + "%";
    }

    function endSession(completed) {
        if (!session.active) return;
        session.active = false;
        if (session._timer) {
            clearTimeout(session._timer);
            session._timer = null;
        }
        $("studyOverlay").classList.add("hidden");
        renderToday();
        if (completed) {
            alert("本次共学习 " + session.done + " 条知识点，完成！");
        }
        autoSync();
    }

    // ---------- 管理 ----------
    function renderManage() {
        $("manageCat").innerHTML = catOptions("全部");
        $("searchInput").value = "";
        selectedIds = {};
        renderCardList();
    }

    function renderCardList() {
        var kw = ($("searchInput").value || "").trim().toLowerCase();
        var cat = $("manageCat").value;
        var today = KM.todayISO();
        var list = state.cards.filter(function (c) {
            if (kw && c.front.toLowerCase().indexOf(kw) < 0 && c.back.toLowerCase().indexOf(kw) < 0) {
                return false;
            }
            if (cat === "未分类") return !c.category;
            if (cat && cat !== "全部") return c.category === cat;
            return true;
        });
        var html = "";
        list.forEach(function (c) {
            var status = { new: "新卡", learning: "学习中", review: "复习中" }[c.status] || c.status;
            html += '<div class="card card-item" data-uuid="' + esc(c.uuid) + '">' +
                '<div style="flex:2">' +
                '<div class="front">' + esc(c.front) + '</div>' +
                '<div class="back">' + esc(c.back) + "</div>" +
                "</div>" +
                '<div class="tag">' + esc(c.category || "未分类") + " · " + status + "</div>" +
                "</div>";
        });
        if (!list.length) {
            html = '<div class="card"><div class="hint" style="margin:0">没有找到知识点，点「新增」或「快捷导入」添加吧</div></div>';
        }
        $("cardList").innerHTML = html;
        $("cardCount").textContent = "共 " + state.cards.length + " 条知识点，当前显示 " + list.length + " 条";
    }

    function openCardModal(card) {
        var isNew = !card;
        var html =
            '<div class="modal">' +
            "<h3>" + (isNew ? "新增知识点" : "编辑知识点") + "</h3>" +
            "<label>正面（题目 / 问题）</label>" +
            '<textarea id="mFront">' + esc(card ? card.front : "") + "</textarea>" +
            "<label>背面（答案 / 解释）</label>" +
            '<textarea id="mBack">' + esc(card ? card.back : "") + "</textarea>" +
            "<label>分类</label>" +
            '<select id="mCat">' + catOptions(card ? card.category : "") + "</select>" +
            '<div class="btn-row">' +
            '<button class="btn" id="mSave">保存</button>' +
            '<button class="btn secondary" id="mCancel">取消</button>' +
            "</div></div>";
        showModal(html);
        $("mSave").onclick = function () {
            var front = $("mFront").value.trim();
            if (!front) {
                alert("正面内容不能为空");
                return;
            }
            var cat = $("mCat").value;
            if (cat === "全部") cat = "";
            if (isNew) {
                var c = KM.createCard(front, $("mBack").value.trim(), cat);
                state.cards.push(c);
            } else {
                card.front = front;
                card.back = $("mBack").value.trim();
                card.category = cat;
                card.updated = KM.nowStamp();
            }
            save();
            closeModal();
            renderCardList();
            autoSync();
        };
        $("mCancel").onclick = closeModal;
    }

    function deleteSelected() {
        var uuids = Object.keys(selectedIds);
        if (!uuids.length) {
            alert("请先在列表中点击选择要删除的知识点");
            return;
        }
        if (!confirm("确定删除选中的 " + uuids.length + " 条知识点吗？\n删除后不可恢复。")) return;
        var set = {};
        uuids.forEach(function (u) {
            set[u] = true;
        });
        state.cards = state.cards.filter(function (c) {
            if (set[c.uuid]) {
                state.meta.deleted.push(c.uuid);
                return false;
            }
            return true;
        });
        save();
        renderCardList();
        autoSync();
    }

    // 分类管理
    function openCatsModal() {
        renderCats();
    }

    function renderCats() {
        var html =
            '<div class="modal">' +
            "<h3>分类管理</h3>" +
            '<div id="catList"></div>' +
            '<div class="btn-row">' +
            '<button class="btn" id="catAdd">新增分类</button>' +
            '<button class="btn secondary" id="catClose">关闭</button>' +
            "</div></div>";
        showModal(html);
        var listHtml = "";
        state.categories.forEach(function (name) {
            var count = state.cards.filter(function (c) { return c.category === name; }).length;
            listHtml += '<div class="item-row"><span>' + esc(name) + "（" + count + " 条）</span>" +
                '<span class="ops"><button data-op="rename" data-name="' + esc(name) + '">重命名</button>' +
                '<button class="del" data-op="del" data-name="' + esc(name) + '">删除</button></span></div>';
        });
        $("catList").innerHTML = listHtml || '<div class="hint" style="margin:8px 0">还没有分类，点「新增分类」创建一个</div>';
        $("catList").querySelectorAll("button[data-op]").forEach(function (b) {
            b.onclick = function () {
                var op = b.dataset.op;
                var name = b.dataset.name;
                if (op === "rename") {
                    var nv = prompt("新的分类名称：", name);
                    if (nv === null) return;
                    nv = nv.trim();
                    if (!nv) return alert("分类名称不能为空");
                    if (nv !== name && state.categories.indexOf(nv) >= 0) return alert("分类「" + nv + "」已经存在");
                    state.categories[state.categories.indexOf(name)] = nv;
                    state.cards.forEach(function (c) {
                        if (c.category === name) {
                            c.category = nv;
                            c.updated = KM.nowStamp();
                        }
                    });
                    save();
                    renderCats();
                    autoSync();
                } else {
                    var count = state.cards.filter(function (c) { return c.category === name; }).length;
                    if (!confirm("确定删除分类「" + name + "」吗？\n其中 " + count + " 条知识点将变为「未分类」。")) return;
                    state.categories.splice(state.categories.indexOf(name), 1);
                    state.cards.forEach(function (c) {
                        if (c.category === name) {
                            c.category = "";
                            c.updated = KM.nowStamp();
                        }
                    });
                    save();
                    renderCats();
                    autoSync();
                }
            };
        });
        $("catAdd").onclick = function () {
            var nv = prompt("分类名称：");
            if (nv === null) return;
            nv = nv.trim();
            if (!nv) return alert("分类名称不能为空");
            if (state.categories.indexOf(nv) >= 0) return alert("分类「" + nv + "」已经存在");
            state.categories.push(nv);
            save();
            renderCats();
            autoSync();
        };
        $("catClose").onclick = closeModal;
    }

    // ---------- 导入 ----------
    function startImport() {
        if (window.AndroidBridge) {
            AndroidBridge.pickImport();
        } else {
            alert("请在安卓应用内使用导入功能");
        }
    }

    window.KM.onImportResult = function (json) {
        if (!json) {
            closeModal();
            return;
        }
        var data = typeof json === "string" ? JSON.parse(json) : json;
        if (data.error) {
            alert("读取文件失败：" + data.error);
            return;
        }
        openImportModal(data);
    };

    function openImportModal(data) {
        var rows = data.rows || [];
        var header = rows.length && isHeaderRow(rows[0]);
        var preview = rows.slice(header ? 1 : 0, header ? 6 : 5).map(function (r) {
            return esc(r[0] || "") + "  →  " + esc(r[1] || "");
        }).join("<br>") || "（无数据）";
        var html =
            '<div class="modal">' +
            "<h3>快捷导入</h3>" +
            '<div class="hint" style="text-align:left;margin-bottom:8px">文件：' + esc(data.name || "") + "（" + rows.length + " 行）</div>" +
            "<label><input type='checkbox' id='impHeader'" + (header ? " checked" : "") + "> 第一行是标题</label>" +
            "<label>导入到分类</label>" +
            '<select id="impCat">' + catOptions("") + "</select>" +
            "<label>预览（前 5 条）</label>" +
            '<div class="card" style="margin:0;font-size:12px;color:var(--sub);overflow:auto;max-height:120px">' + preview + "</div>" +
            '<div class="btn-row">' +
            '<button class="btn" id="impGo">开始导入</button>' +
            '<button class="btn secondary" id="impCancel">取消</button>' +
            "</div></div>";
        showModal(html);
        $("impGo").onclick = function () {
            var cat = $("impCat").value;
            if (cat === "全部") cat = "";
            var skip = $("impHeader").checked ? 1 : 0;
            var added = 0;
            for (var i = skip; i < rows.length; i++) {
                var r = rows[i];
                var front = String(r[0] || "").trim();
                var back = String(r[1] || "").trim();
                if (!front && !back) continue;
                if (!front) {
                    front = back;
                    back = "";
                }
                state.cards.push(KM.createCard(front, back, cat));
                added++;
            }
            save();
            closeModal();
            renderCardList();
            alert("成功导入 " + added + " 条知识点");
            autoSync();
        };
        $("impCancel").onclick = closeModal;
    }

    function isHeaderRow(row) {
        var known = ["正面", "题目", "问题", "front", "question", "q", "背面", "答案", "解释", "back", "answer", "a"];
        return row.some(function (c) {
            return known.indexOf(String(c).trim().toLowerCase()) >= 0;
        });
    }

    // ---------- 统计 ----------
    function renderStats() {
        var s = KM.stats(state.cards, state.daily, state.checkins);
        var items = [
            ["总数", s.total, "var(--accent)"],
            ["已掌握", s.mastered, "var(--green)"],
            ["学习中", s.learning, "var(--amber)"],
            ["未学习", s.todo, "var(--sub)"],
            ["学习天数", s.days, "var(--accent)"],
            ["今日新学", s.todayNew, "var(--blue)"],
            ["今日复习", s.todayReview, "var(--blue)"],
            ["遗忘次数", s.forgot, "var(--red)"],
            ["累计打卡", s.checkins, "#9B6CF0"],
            ["连续打卡", s.streak, "#E85DA6"]
        ];
        var html = "";
        items.forEach(function (it) {
            html += '<div class="stat-box"><div class="num" style="color:' + it[2] + '">' + it[1] +
                '</div><div class="label">' + it[0] + "</div></div>";
        });
        $("statsGrid").innerHTML = html;
        drawBarChart();
        drawCurve();
    }

    function setupCanvas(cv) {
        var dpr = window.devicePixelRatio || 1;
        var rect = cv.getBoundingClientRect();
        var w = Math.max(80, rect.width);
        var h = Math.max(80, rect.height || 180);
        cv.width = w * dpr;
        cv.height = h * dpr;
        var ctx = cv.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { ctx: ctx, w: w, h: h };
    }

    function drawBarChart() {
        var cv = $("barChart");
        var c = setupCanvas(cv);
        var ctx = c.ctx;
        ctx.clearRect(0, 0, c.w, c.h);
        var today = new Date();
        var days = [];
        var values = [];
        for (var i = 13; i >= 0; i--) {
            var d = new Date(today.getTime() - i * 86400000);
            var key = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
            days.push(key);
            var log = state.daily[key] || {};
            values.push((log.new || 0) + (log.review || 0));
        }
        $("barSub").textContent = "共 " + values.reduce(function (a, b) { return a + b; }, 0) + " 次学习";
        var maxv = Math.max.apply(null, values.concat([1]));
        var padL = 34, padR = 14, padT = 18, padB = 20;
        var pw = c.w - padL - padR, ph = c.h - padT - padB;
        ctx.strokeStyle = "#EEF1F8";
        ctx.fillStyle = "#8A93A6";
        ctx.font = "9px sans-serif";
        for (var yv = 0; yv <= maxv; yv += Math.max(1, Math.round(maxv / 3))) {
            var y = padT + ph - ph * yv / maxv;
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(c.w - padR, y);
            ctx.stroke();
            ctx.fillText(String(yv), 2, y + 3);
        }
        var gap = pw / 14;
        var bw = gap * 0.55;
        for (var j = 0; j < 14; j++) {
            var x0 = padL + j * gap + (gap - bw) / 2;
            var bh = ph * values[j] / maxv;
            var y0 = padT + ph - bh;
            roundRect(ctx, x0, y0, bw, bh, 4);
            ctx.fillStyle = "#5B6CF0";
            ctx.fill();
            if (values[j] > 0) {
                ctx.fillStyle = "#5B6472";
                ctx.fillText(String(values[j]), x0 + bw / 2 - 4, y0 - 4);
            }
            ctx.fillStyle = "#8A93A6";
            // 横轴日期只隔天显示，避免标签挤在一起
            if (j % 2 === 0) {
                ctx.textAlign = "center";
                var lx = x0 + bw / 2;
                if (lx < padL + 18) {
                    ctx.textAlign = "left";
                    lx = padL + 2;
                } else if (lx > c.w - padR - 18) {
                    ctx.textAlign = "right";
                    lx = c.w - padR - 2;
                }
                ctx.fillText(days[j].slice(5), lx, c.h - 6);
                ctx.textAlign = "left";
            }
        }
    }

    function drawCurve() {
        var cv = $("curveChart");
        var c = setupCanvas(cv);
        var ctx = c.ctx;
        ctx.clearRect(0, 0, c.w, c.h);
        var stabs = KM.stabilities(state.cards);
        var maxDays = 30;
        var padL = 34, padR = 26, padT = 26, padB = 24;
        var pw = c.w - padL - padR, ph = c.h - padT - padB;

        function X(t) { return padL + pw * t / maxDays; }
        function Y(r) { return padT + ph * (1 - r); }

        ctx.strokeStyle = "#EEF1F8";
        ctx.fillStyle = "#8A93A6";
        ctx.font = "9px sans-serif";
        for (var yv = 0; yv <= 100; yv += 20) {
            var y = Y(yv / 100);
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(c.w - padR, y);
            ctx.stroke();
            ctx.fillText(String(yv), 2, y + 3);
        }
        ctx.textAlign = "center";
        [0, 7, 15, 30].forEach(function (t) {
            var lx = X(t);
            if (t === 0) lx = padL + 10;
            else if (t === 30) lx = c.w - padR - 10;
            ctx.fillText(t + "天", lx, c.h - 6);
        });
        ctx.textAlign = "left";

        if (!stabs.length) {
            $("curveSub").textContent = "暂无已学数据，先去「今日学习」背几条吧";
            ctx.fillStyle = "#8A93A6";
            ctx.font = "12px sans-serif";
            ctx.fillText("还没有已学习的知识点", padL + 10, c.h / 2);
            return;
        }
        var avgS = stabs.reduce(function (a, b) { return a + b; }, 0) / stabs.length;
        $("curveSub").textContent = "平均稳定度 " + avgS.toFixed(1) + " 天 · FSRS 模型预测未来 30 天保持率";

        function line(color, width, s) {
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.beginPath();
            for (var t = 0; t <= maxDays; t++) {
                var yv2 = Y(KM.fsrsRetention(t, s));
                if (t === 0) ctx.moveTo(X(t), yv2);
                else ctx.lineTo(X(t), yv2);
            }
            ctx.stroke();
        }
        line("#4C8DFF", 1.5, 1);
        line("#2FC98A", 1.5, 7);
        line("#F5A623", 1.5, 30);
        line("#5B6CF0", 3, avgS);

        // 90% 复习线
        ctx.strokeStyle = "#B9C0D4";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, Y(0.9));
        ctx.lineTo(c.w - padR, Y(0.9));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#8A93A6";
        ctx.fillText("90%", c.w - padR - 28, Y(0.9) - 4);

        // 图例：四等分均匀分布，整齐不挤
        var slots = [["用户", "#5B6CF0"], ["1天", "#4C8DFF"], ["7天", "#2FC98A"], ["30天", "#F5A623"]];
        var slotW = (c.w - padL - padR) / slots.length;
        slots.forEach(function (lg, i) {
            var cx = padL + slotW * i + slotW / 2;
            ctx.strokeStyle = lg[1];
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(cx - 15, 14);
            ctx.lineTo(cx - 3, 14);
            ctx.stroke();
            ctx.fillStyle = "#5A6478";
            ctx.font = "9px sans-serif";
            ctx.textAlign = "left";
            ctx.fillText(lg[0], cx + 2, 17);
        });
        ctx.textAlign = "left";
    }

    function roundRect(ctx, x, y, w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    // ---------- 同步 ----------
    function updateSyncUI() {
        $("syncServer").value = state.account.server || "";
        $("syncUser").value = state.account.username || "";
        if (state.account.token) {
            $("syncStatus").textContent = "已登录：" + (state.account.username || "") +
                "\n上次同步：" + (state.account.lastSync || "尚未同步");
        } else {
            $("syncStatus").textContent = "当前未登录";
        }
    }

    function serverUrl() {
        var u = $("syncServer").value.trim().replace(/\/+$/, "");
        if (u && u.indexOf("://") < 0) u = "http://" + u;
        return u;
    }

    function httpJson(url, payload) {
        return fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        }).then(function (resp) {
            return resp.json().catch(function () {
                return { error: "服务器返回异常（HTTP " + resp.status + "）" };
            });
        }).catch(function (e) {
            return { error: "无法连接服务器：" + e.message };
        });
    }

    function doRegister() {
        var u = serverUrl();
        var name = $("syncUser").value.trim();
        var pass = $("syncPass").value;
        if (!u || !name || !pass) return alert("请填写服务器地址、用户名和密码");
        $("syncStatus").textContent = "正在注册…";
        httpJson(u + "/api/register", { username: name, password: pass }).then(function (r) {
            if (r.error) {
                $("syncStatus").textContent = "注册失败：" + r.error;
                return;
            }
            state.account = { server: u, username: r.username || name, token: r.token, lastSync: "" };
            save();
            syncInline().then(function () {
                updateSyncUI();
                alert("注册成功，本地知识点已同步到服务器。");
            });
        });
    }

    function doLogin() {
        var u = serverUrl();
        var name = $("syncUser").value.trim();
        var pass = $("syncPass").value;
        if (!u || !name || !pass) return alert("请填写服务器地址、用户名和密码");
        $("syncStatus").textContent = "正在登录…";
        httpJson(u + "/api/login", { username: name, password: pass }).then(function (r) {
            if (r.error) {
                $("syncStatus").textContent = "登录失败：" + r.error;
                return;
            }
            state.account = { server: u, username: r.username || name, token: r.token, lastSync: "" };
            if (r.data && r.data.cards) {
                reconcile(r.data);
            }
            save();
            syncInline().then(function () {
                updateSyncUI();
                alert("登录成功，知识点已同步。");
            });
        });
    }

    function doLogout() {
        if (!state.account.token) return alert("当前未登录");
        state.account = { server: state.account.server || "", username: "", token: "", lastSync: "" };
        save();
        updateSyncUI();
        alert("已退出登录。本地数据仍然保留。");
    }

    /** 登录去重：本地从未学习过、且与服务器内容相同的卡片直接采用服务器的 */
    function reconcile(remote) {
        var serverKeys = {};
        (remote.cards || []).forEach(function (c) {
            if (c && c.front && c.back) serverKeys[c.front + "\u0000" + c.back] = true;
        });
        if (!Object.keys(serverKeys).length) return;
        state.cards = state.cards.filter(function (c) {
            var untouched = c.status === "new" && (c.reps || 0) === 0 && !c.last;
            return !(untouched && serverKeys[c.front + "\u0000" + c.back]);
        });
    }

    function syncInline() {
        if (!state.account.token) {
            return Promise.resolve({ error: "未登录" });
        }
        var payload = KM.buildSyncPayload(state);
        return httpJson(state.account.server + "/api/sync", {
            token: state.account.token,
            cards: payload.cards,
            categories: payload.categories,
            deleted: payload.deleted
        }).then(function (r) {
            if (r.error) return r;
            var merged = KM.mergeSyncData(state, r);
            state.cards = KM.normalizeCards(merged.cards);
            state.categories = merged.categories;
            state.meta.deleted = [];
            state.account.lastSync = new Date().toTimeString().slice(0, 8);
            save();
            if (curTab === "today") renderToday();
            if (curTab === "manage") renderCardList();
            return r;
        });
    }

    function syncNow() {
        if (!state.account.token) return alert("请先登录账号");
        $("syncStatus").textContent = "正在同步…";
        syncInline().then(function (r) {
            if (r.error) {
                $("syncStatus").textContent = "同步失败：" + r.error;
            } else {
                updateSyncUI();
            }
        });
    }

    var syncing = false;

    function autoSync() {
        if (!state.account.token || syncing) return;
        syncing = true;
        syncInline().finally(function () {
            syncing = false;
        });
    }

    // ---------- 设置 ----------
    function loadSettings() {
        $("setNew").value = state.settings.dailyNew || 20;
        $("setReview").value = state.settings.dailyReview || 100;
    }

    function saveSettings() {
        var n = parseInt($("setNew").value, 10);
        var r = parseInt($("setReview").value, 10);
        if (isNaN(n) || isNaN(r)) return alert("请输入有效数字");
        state.settings.dailyNew = Math.max(1, Math.min(500, n));
        state.settings.dailyReview = Math.max(10, Math.min(2000, r));
        save();
        alert("设置已保存");
    }

    // ---------- 弹窗 ----------
    function showModal(html) {
        $("modalRoot").innerHTML = '<div class="modal-mask">' + html + "</div>";
    }

    function closeModal() {
        $("modalRoot").innerHTML = "";
    }

    // ---------- 绑定事件 ----------
    function bind() {
        document.querySelectorAll("#tabbar button").forEach(function (b) {
            b.onclick = function () {
                switchTab(b.dataset.tab);
            };
        });

        $("todayCat").addEventListener("change", function () {
            state.settings.studyCategory = $("todayCat").value === "全部" ? "" : $("todayCat").value;
            save();
            renderToday();
        });
        $("todayNew").addEventListener("change", function () {
            var n = parseInt($("todayNew").value, 10);
            if (!isNaN(n)) {
                state.settings.dailyNew = Math.max(1, Math.min(500, n));
                save();
            }
            renderToday();
        });
        $("btnStart").onclick = startSession;
        $("btnCheckin").onclick = doCheckin;

        $("cardArea").onclick = flipCard;
        $("ratingRow").querySelectorAll("button").forEach(function (b) {
            b.onclick = function () {
                rateCard(parseInt(b.dataset.rating, 10));
            };
        });
        $("btnQuit").onclick = function () {
            endSession(false);
        };

        $("searchInput").addEventListener("input", renderCardList);
        $("manageCat").addEventListener("change", renderCardList);
        $("cardList").addEventListener("click", function (e) {
            var item = e.target.closest(".card-item");
            if (!item) return;
            var uuid = item.dataset.uuid;
            if (selectedIds[uuid]) {
                delete selectedIds[uuid];
                item.style.outline = "none";
            } else {
                selectedIds[uuid] = true;
                item.style.outline = "2px solid var(--accent)";
            }
        });
        $("btnAdd").onclick = function () {
            openCardModal(null);
        };
        $("btnImport").onclick = startImport;
        $("btnCats").onclick = openCatsModal;
        $("btnDelete").onclick = deleteSelected;

        $("btnRegister").onclick = doRegister;
        $("btnLogin").onclick = doLogin;
        $("btnLogout").onclick = doLogout;
        $("btnSyncNow").onclick = syncNow;

        $("btnSaveSettings").onclick = saveSettings;
    }

    // ---------- 启动 ----------
    function init() {
        var d = new Date();
        var week = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
        $("dateChip").textContent = d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日 星期" + week;
        if (state.cards.length === 0 && !state.meta.samplesAdded) {
            [
                ["世界上面积最大的国家", "俄罗斯"],
                ["中国最长的河流", "长江"],
                ["一年有多少个节气", "24个"],
                ["中国四大发明", "造纸术、印刷术、指南针、火药"],
                ["《红楼梦》的作者", "曹雪芹"],
                ["水的化学式", "H₂O"],
                ["人体最大的器官", "皮肤"],
                ["太阳系中体积最大的行星", "木星"]
            ].forEach(function (p) {
                state.cards.push(KM.createCard(p[0], p[1], ""));
            });
            state.meta.samplesAdded = true;
            save();
        }
        bind();
        renderToday();
        updateSyncUI();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
