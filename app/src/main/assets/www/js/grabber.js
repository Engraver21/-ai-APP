/*
 * 知识点抓取助手（安卓版） - 抓取逻辑与界面
 * 流程：内置题库 → DeepSeek AI 生成（联网搜索已移除）。
 */
"use strict";

(function () {
    var B = window.AndroidBridge;
    var cfgKey = "km_grab_config";
    var callbacks = {};
    var nextId = 1;
    var resultRows = [];

    window.__kmcb = function (id, json) {
        var f = callbacks[id];
        if (f) {
            delete callbacks[id];
            f(typeof json === "string" ? safeParse(json) : json);
        }
    };

    function safeParse(s) {
        try {
            return JSON.parse(s);
        } catch (e) {
            return { error: String(s).slice(0, 300) };
        }
    }

    // ---------------- 网络桥 ----------------
    function httpGet(url, cb) {
        if (B && B.httpGet) {
            var id = "c" + (nextId++);
            callbacks[id] = cb;
            B.httpGet(url, id);
            return;
        }
        fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } })
            .then(function (r) { return r.text(); })
            .then(function (t) { cb({ code: 200, body: t }); })
            .catch(function (e) { cb({ error: String(e) }); });
    }

    function httpPost(url, body, cb) {
        if (B && B.httpPost) {
            var id = "c" + (nextId++);
            callbacks[id] = cb;
            B.httpPost(url, body, id);
            return;
        }
        fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: body
        }).then(function (r) { return r.text(); })
          .then(function (t) { cb({ code: 200, body: t }); })
          .catch(function (e) { cb({ error: String(e) }); });
    }

    function saveCsv(name, content) {
        if (B && B.saveCsv) {
            B.saveCsv(name, content);
        } else {
            alert("请在安卓应用内导出 CSV");
        }
    }

    window.KM_GRAB = window.KM_GRAB || {};
    window.KM_GRAB.onExportResult = function (ok) {
        var el = byId("gLog");
        if (el) {
            addLog(ok ? "CSV 已保存到手机存储" : "保存取消或失败");
        }
    };

    // ---------------- 基础工具 ----------------
    function byId(id) { return document.getElementById(id); }

    function clean(s) {
        return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    }

    function dedupe(rows) {
        var seen = {};
        var out = [];
        (rows || []).forEach(function (r) {
            var f = clean(r[0]);
            var b = clean(r[1]);
            if (!f && !b) return;
            var k = f.toLowerCase();
            if (seen[k]) return;
            seen[k] = true;
            out.push([f, b]);
        });
        return out;
    }

    function cjkCount(s) {
        var m = String(s || "").match(/[\u4e00-\u9fff]/g);
        return m ? m.length : 0;
    }

    // ---------------- 内置题库 ----------------
    var PACK_KEYWORDS = [
        ["英语常用短语", ["短语", "词组", "英语短语", "固定搭配"]],
        ["英语四级高频词", ["四级", "四级词汇", "四级单词", "四级高频", "英语", "单词", "词汇", "六级"]],
        ["医学常识", ["医学", "医疗", "健康", "急救", "养生", "护理"]],
        ["生活常识", ["生活常识", "生活小常识", "日常常识", "生活技巧"]],
        ["历史地理常识", ["历史", "地理", "朝代", "首都", "国家首都"]],
        ["公务员考试常识", ["公务员", "公考", "行测", "事业单位", "考试常识"]],
        ["计算机与办公常识", ["计算机", "电脑", "办公", "office"]]
    ];

    function matchPack(q) {
        q = (q || "").toLowerCase();
        for (var i = 0; i < PACK_KEYWORDS.length; i++) {
            var name = PACK_KEYWORDS[i][0];
            var kws = PACK_KEYWORDS[i][1];
            for (var j = 0; j < kws.length; j++) {
                if (q.indexOf(kws[j].toLowerCase()) >= 0) {
                    if (window.KM_PACKS && window.KM_PACKS[name]) {
                        return name;
                    }
                }
            }
        }
        return null;
    }

    function readPack(name, limit) {
        var rows = (window.KM_PACKS && window.KM_PACKS[name]) || [];
        var out = rows.slice(0, limit && limit > 0 ? limit : rows.length);
        return dedupe(out);
    }

    // ---------------- 文本整理 ----------------
    function textToPairs(text) {
        var lines = String(text || "").split(/\r?\n/).map(function (l) {
            return l.trim();
        }).filter(Boolean);
        var rows = [];
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            var sep = -1;
            if (line.indexOf("\t") >= 0) sep = line.indexOf("\t");
            if (sep < 0 && line.indexOf("|") >= 0) sep = line.indexOf("|");
            if (sep >= 0) {
                rows.push([clean(line.slice(0, sep)), clean(line.slice(sep + 1))]);
                continue;
            }
            if (line.slice(-1) === "？" || line.slice(-1) === "?") {
                var j = i + 1;
                while (j < lines.length && isBoilerplate(lines[j])) j++;
                if (j < lines.length) {
                    rows.push([line, lines[j]]);
                    i = j;
                    continue;
                }
            }
            var colon = line.search(/[：:]/);
            if (colon > 0) {
                rows.push([clean(line.slice(0, colon)), clean(line.slice(colon + 1))]);
                continue;
            }
            rows.push([line, ""]);
        }
        return dedupe(rows);
    }

    function isBoilerplate(line) {
        line = String(line || "").trim();
        if (line.length <= 1) return true;
        if (/^(第[一二三四五六七八九十\d]+[章节篇课]|图\d+|表\d+|注[:：]|来源|参考|责任编辑|声明|广告|下一页|上一篇|下一篇|返回|目录)/.test(line)) {
            return true;
        }
        return false;
    }

    // ---------------- 傻瓜式自动抓取 ----------------
    function autoFetch(query, limit, onStatus, aiCfg) {
        return new Promise(function (resolve, reject) {
            var q = clean(query);
            if (!q) {
                reject(new Error("请输入主题"));
                return;
            }
            var pack = matchPack(q);
            if (pack) {
                onStatus("已匹配内置知识包「" + pack + "」（离线题库）", 1);
                resolve({ rows: readPack(pack, limit), source: "内置知识包「" + pack + "」" });
                return;
            }
            if (aiCfg && aiCfg.key) {
                onStatus("内置题库没有这个主题，改用 DeepSeek AI 生成…", 0.3);
                aiGenerate(q, Math.min(limit || 20, 50), aiCfg, function (rows, err) {
                    if (err) {
                        reject(new Error("AI 生成失败：" + err));
                    } else {
                        onStatus("完成：AI 生成了 " + rows.length + " 条", 1);
                        resolve({ rows: rows, source: "DeepSeek AI 生成" });
                    }
                });
                return;
            }
            reject(new Error(
                "内置题库没有「" + q + "」。\n" +
                "请到「AI 生成」页填好 DeepSeek 密钥并点「测试连接」确认可用，之后会自动用 AI 生成。"));
        });
    }

    function limitRows(rows, limit) {
        if (limit && limit > 0) return rows.slice(0, limit);
        return rows;
    }

    // ---------------- 批量查词（有道） ----------------
    function batchWords(words, onStatus) {
        return new Promise(function (resolve) {
            var list = [];
            words.forEach(function (w) {
                var x = clean(w);
                if (x) list.push(x);
            });
            var rows = [];
            var i = 0;
            function next() {
                if (i >= list.length) {
                    onStatus("完成，共查询 " + rows.length + " 个单词", 1);
                    resolve(rows);
                    return;
                }
                var w = list[i++];
                onStatus("正在查询 " + i + "/" + list.length + "：" + w,
                    0.95 * i / list.length);
                if (/[\u4e00-\u9fff]/.test(w)) {
                    rows.push([w, "（这是中文，请填写英文单词）"]);
                    next();
                    return;
                }
                fetchYoudaoWord(w, function (pair) {
                    rows.push(pair);
                    next();
                });
            }
            next();
        });
    }

    function fetchYoudaoWord(word, cb) {
        var url = "https://dict.youdao.com/result?word=" +
            encodeURIComponent(word) + "&lang=en";
        httpGet(url, function (res) {
            if (res.error || !res.body) {
                cb([word, "（未查到释义，请检查拼写）"]);
                return;
            }
            cb(parseYoudao(res.body, word));
        });
    }

    function parseYoudao(html, word) {
        var idx = html.indexOf("简明");
        var seg = (idx >= 0 ? html.slice(idx, idx + 2600) : html)
            .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6]|section|article)>/gi, " ")
            .replace(/<[^>]+>/g, "")
            .replace(/\s+/g, " ");
        var pos = "(v(?:t|i)?(?:\\.\\s*&\\s*v(?:t|i)?\\.?)?|n|adj|adv|prep|conj|pron|num|art|aux|modal)";
        var pat = new RegExp(pos +
            "\\.?(?:\\s+|(?=[\\u4e00-\\u9fff（【]))([\\u4e00-\\u9fff（【][\\u4e00-\\u9fff（）()，,、；;：:·A-Za-z0-9%℃\\-—~…《》〈〉“”‘’ ]{4,500})", "g");
        var best = null;
        var bestScore = -1;
        var m;
        while ((m = pat.exec(seg)) !== null) {
            var g = m[2];
            var n = cjkCount(g);
            if (n < 4) continue;
            var score = n + (/[，、；：（）()]|……/.test(g) ? 30 : 0);
            if (score > bestScore) {
                bestScore = score;
                best = m;
            }
        }
        if (!best) {
            return [word, "（未查到释义，请检查拼写）"];
        }
        var meaning = best[2].split(
            /初中\s*\/\s*高中|初中|高中|第三人称|现在分词|过去式|过去分词|比较级|最高级|复数|近义词|同义词|派生|词根/
        )[0];
        meaning = meaning.replace(
            /\s*(?:v(?:t|i)?|n|adj|adv|prep|conj|pron|num|art|aux|modal)\.?$/, "");
        meaning = meaning.trim().replace(/[，,；;、\s]+$/, "");
        return [word, best[1] + ". " + meaning.slice(0, 150)];
    }

    // ---------------- DeepSeek AI ----------------
    function getConfig() {
        var base = { base: "https://api.deepseek.com", key: "", model: "deepseek-v4-flash" };
        try {
            var raw = localStorage.getItem(cfgKey);
            if (raw) {
                var d = JSON.parse(raw);
                for (var k in base) {
                    if (d[k] !== undefined) base[k] = d[k];
                }
            }
        } catch (e) { /* ignore */ }
        return base;
    }

    function saveConfig(cfg) {
        try {
            localStorage.setItem(cfgKey, JSON.stringify(cfg));
        } catch (e) { /* ignore */ }
    }

    function aiGenerate(topic, count, cfg, cb) {
        if (!cfg.key) {
            cb(null, "还没有配置 API 密钥，请到「AI 生成」填好 DeepSeek 密钥");
            return;
        }
        var prompt = "请围绕「" + topic + "」生成 " + count + " 条用于记忆卡片的知识点。\n" +
            "要求：\n" +
            "1. 每条一行，格式严格为：题目|答案（用半角竖线分隔，不要多余符号）；\n" +
            "2. 题目是问题或关键词，答案是简洁准确的知识内容；\n" +
            "3. 不要编号，不要输出任何解释或额外文字；\n" +
            "4. 不要出现重复的题目。\n" +
            "输出示例：\n中国最长的河流|长江\n";
        var payload = JSON.stringify({
            model: cfg.model || "deepseek-v4-flash",
            messages: [
                { role: "system", content: "你是知识点整理助手，严格按用户要求输出，不要多余文字。" },
                { role: "user", content: prompt }
            ],
            temperature: 0.5,
            stream: false
        });
        var url = cfg.base.replace(/\/+$/, "") + "/chat/completions";

        function doPost(u) {
            httpPost(u, payload, function (res) {
                if (res.error) {
                    cb(null, res.error + "\n请检查接口地址、密钥和网络是否可用。");
                    return;
                }
                var data = safeParse(res.body);
                if (data.code === 404 && u.indexOf("/v1/") < 0) {
                    doPost(u.replace("/chat/completions", "/v1/chat/completions"));
                    return;
                }
                if (data.code === 400 && cfg.model && cfg.model !== cfg.model.toLowerCase()) {
                    payload = payload.replace(cfg.model, cfg.model.toLowerCase());
                    doPost(u);
                    return;
                }
                if (data.error) {
                    var msg = data.error.message || JSON.stringify(data.error);
                    cb(null, "接口错误：" + msg +
                        "\n\n检查：1) 接口地址是否填对（有的平台需要 /v1）；" +
                        "2) 模型名是否按平台提示填写（注意小写）；3) 密钥是否正确。");
                    return;
                }
                var content = data.choices && data.choices[0] &&
                    data.choices[0].message && data.choices[0].message.content;
                if (!content) {
                    cb(null, "接口返回格式异常：" + JSON.stringify(data).slice(0, 200));
                    return;
                }
                cb(parseAIOutput(content, count), null);
            });
        }
        doPost(url);
    }

    function testAi(cfg, cb) {
        aiGenerate("测试连接", 1, cfg, function (rows, err) {
            if (err) {
                cb(false, err);
            } else {
                cb(true, "连接正常，AI 可用");
            }
        });
    }

    function parseAIOutput(text, count) {
        var rows = [];
        String(text || "").split(/\r?\n/).forEach(function (line) {
            line = line.replace(/^\s*[\d一二三四五六七八九十]+[.、)）]\s*/, "").trim();
            if (!line) return;
            var sep = -1;
            if (line.indexOf("\t") >= 0) sep = line.indexOf("\t");
            if (sep < 0 && line.indexOf("|") >= 0) sep = line.indexOf("|");
            if (sep >= 0) {
                rows.push([clean(line.slice(0, sep)), clean(line.slice(sep + 1))]);
            } else {
                var colon = line.indexOf("：");
                if (colon > 0) {
                    rows.push([clean(line.slice(0, colon)), clean(line.slice(colon + 1))]);
                } else {
                    rows.push([line, ""]);
                }
            }
        });
        rows = dedupe(rows);
        if (!rows.length) {
            return [];
        }
        return count && count > 0 ? rows.slice(0, count) : rows;
    }

    // ---------------- 界面 ----------------
    function addLog(text, frac) {
        var el = byId("gLog");
        if (!el) return;
        var div = document.createElement("div");
        div.textContent = text;
        el.appendChild(div);
        el.scrollTop = el.scrollHeight;
        var bar = byId("gProgress");
        if (bar && frac !== undefined && frac !== null) {
            bar.style.width = Math.round(frac * 100) + "%";
        }
    }

    function clearLog() {
        var el = byId("gLog");
        if (el) el.innerHTML = "";
        var bar = byId("gProgress");
        if (bar) bar.style.width = "0%";
    }

    function renderResult() {
        var list = byId("gResultList");
        var cnt = byId("gResultCount");
        if (!list) return;
        list.innerHTML = "";
        if (cnt) cnt.textContent = resultRows.length + " 条";
        var show = resultRows.slice(0, 200);
        show.forEach(function (r) {
            var item = document.createElement("div");
            item.className = "g-item";
            var f = document.createElement("div");
            f.className = "g-front";
            f.textContent = r[0];
            var b = document.createElement("div");
            b.className = "g-back";
            b.textContent = r[1] || "（无答案）";
            item.appendChild(f);
            item.appendChild(b);
            list.appendChild(item);
        });
        if (resultRows.length > 200) {
            var more = document.createElement("div");
            more.className = "g-more";
            more.textContent = "仅显示前 200 条，导入时全部导入";
            list.appendChild(more);
        }
        var sel = byId("gImportCat");
        if (sel) {
            var cats = window.KM && KM.getCategories ? KM.getCategories() : [];
            var html = '<option value="">未分类</option>';
            cats.forEach(function (c) {
                html += '<option value="' + escAttr(c) + '">' + escHtml(c) + "</option>";
            });
            sel.innerHTML = html;
        }
    }

    function escHtml(s) {
        return String(s == null ? "" : s).replace(/&/g, "&amp;")
            .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function escAttr(s) {
        return escHtml(s);
    }

    function importToLibrary() {
        if (!resultRows.length) {
            alert("当前没有可导入的知识点");
            return;
        }
        var cat = byId("gImportCat") ? byId("gImportCat").value : "";
        if (!window.KM || !KM.addCards) {
            alert("知识库接口不可用");
            return;
        }
        var res = KM.addCards(resultRows, cat);
        var msg = "已导入 " + res.added + " 条知识点到知识库";
        if (res.skipped > 0) {
            msg += "（跳过重复 " + res.skipped + " 条）";
        }
        alert(msg);
        if (res.added > 0 && confirm("是否同时保存为文本文件（CSV）？")) {
            exportCsv();
        }
        resultRows = [];
        renderResult();
    }

    function exportCsv() {
        if (!resultRows.length) {
            alert("当前没有可导出的知识点");
            return;
        }
        var lines = ["正面,背面"];
        resultRows.forEach(function (r) {
            lines.push(csvCell(r[0]) + "," + csvCell(r[1]));
        });
        var name = "知识点_" + new Date().toISOString().slice(0, 10) + ".csv";
        saveCsv(name, lines.join("\n"));
    }

    function csvCell(s) {
        s = String(s == null ? "" : s).replace(/"/g, '""');
        return '"' + s + '"';
    }

    function busy(on) {
        ["gBtnAuto", "gBtnWords", "gBtnPaste", "gBtnAi", "gBtnSaveAi", "gBtnTestAi"]
            .forEach(function (id) {
                var el = byId(id);
                if (el) el.disabled = on;
            });
    }

    function showGrabTab(name) {
        ["gt-auto", "gt-words", "gt-paste", "gt-ai"].forEach(function (p) {
            var el = byId(p);
            if (el) el.classList.toggle("hidden", p !== "gt-" + name);
        });
        document.querySelectorAll("#screen-grab .grab-tabs button").forEach(function (b) {
            b.classList.toggle("active", b.dataset.gtab === name);
        });
    }

    function initGrabber() {
        if (!byId("screen-grab")) return;
        document.querySelectorAll("#screen-grab .grab-tabs button").forEach(function (b) {
            b.onclick = function () { showGrabTab(b.dataset.gtab); };
        });
        var cfg = getConfig();
        if (byId("gAiBase")) byId("gAiBase").value = cfg.base;
        if (byId("gAiKey")) byId("gAiKey").value = cfg.key;
        if (byId("gAiModel")) byId("gAiModel").value = cfg.model;

        if (byId("gBtnAuto")) byId("gBtnAuto").onclick = doAuto;
        if (byId("gBtnWords")) byId("gBtnWords").onclick = doWords;
        if (byId("gBtnPaste")) byId("gBtnPaste").onclick = doPaste;
        if (byId("gBtnAi")) byId("gBtnAi").onclick = doAi;
        if (byId("gBtnSaveAi")) byId("gBtnSaveAi").onclick = saveAiCfg;
        if (byId("gBtnTestAi")) byId("gBtnTestAi").onclick = doTestAi;
        if (byId("gBtnImport")) byId("gBtnImport").onclick = importToLibrary;
        if (byId("gBtnExport")) byId("gBtnExport").onclick = exportCsv;
        if (byId("gBtnClear")) byId("gBtnClear").onclick = function () {
            resultRows = [];
            renderResult();
        };
        var chips = document.querySelectorAll("#gt-auto .g-chips button");
        for (var ci = 0; ci < chips.length; ci++) {
            chips[ci].onclick = function () {
                var t = this.getAttribute("data-topic");
                if (byId("gTopic")) byId("gTopic").value = t;
                doAuto();
            };
        }
        showGrabTab("auto");
    }

    function doAuto() {
        var topic = byId("gTopic") ? byId("gTopic").value : "";
        if (!clean(topic)) {
            alert("请先输入你想学的主题");
            return;
        }
        var limit = parseInt(byId("gLimit").value, 10) || 0;
        clearLog();
        busy(true);
        autoFetch(topic, limit, addLog, getConfig())
            .then(function (res) {
                resultRows = res.rows;
                renderResult();
                addLog("完成：" + res.source + "，共 " + res.rows.length + " 条", 1);
                busy(false);
            })
            .catch(function (err) {
                addLog("失败：" + err.message);
                alert(String(err.message));
                busy(false);
            });
    }

    function doWords() {
        var text = byId("gWords") ? byId("gWords").value : "";
        var words = text.split(/\r?\n/).map(function (w) { return w.trim(); })
            .filter(Boolean);
        if (!words.length) {
            alert("请先输入英文单词，每行一个");
            return;
        }
        clearLog();
        busy(true);
        batchWords(words, addLog).then(function (rows) {
            resultRows = rows;
            renderResult();
            busy(false);
        });
    }

    function doPaste() {
        var text = byId("gPaste") ? byId("gPaste").value : "";
        if (!clean(text)) {
            alert("请先粘贴内容");
            return;
        }
        resultRows = textToPairs(text);
        renderResult();
        addLog("已整理 " + resultRows.length + " 条", 1);
    }

    function saveAiCfg() {
        var cfg = {
            base: (byId("gAiBase") ? byId("gAiBase").value : "").trim() || "https://api.deepseek.com",
            key: (byId("gAiKey") ? byId("gAiKey").value : "").trim(),
            model: (byId("gAiModel") ? byId("gAiModel").value : "").trim() || "deepseek-v4-flash"
        };
        saveConfig(cfg);
        addLog("AI 设置已保存", 1);
        alert("AI 设置已保存，傻瓜模式搜不到题库时也会自动用 AI 生成。");
    }

    function doTestAi() {
        var cfg = {
            base: (byId("gAiBase") ? byId("gAiBase").value : "").trim() || "https://api.deepseek.com",
            key: (byId("gAiKey") ? byId("gAiKey").value : "").trim(),
            model: (byId("gAiModel") ? byId("gAiModel").value : "").trim() || "deepseek-v4-flash"
        };
        if (!cfg.key) {
            alert("请先填写 API 密钥再测试");
            return;
        }
        saveConfig(cfg);
        clearLog();
        busy(true);
        addLog("正在测试连接…", 0.4);
        testAi(cfg, function (ok, msg) {
            busy(false);
            addLog(ok ? "测试成功：" + msg : "测试失败：" + msg, ok ? 1 : 0.4);
            alert(ok ? "连接正常，AI 可用" : msg);
        });
    }

    function doAi() {
        var topic = byId("gAiTopic") ? byId("gAiTopic").value : "";
        if (!clean(topic)) {
            alert("请先填写 AI 主题");
            return;
        }
        var cfg = {
            base: (byId("gAiBase") ? byId("gAiBase").value : "").trim() || "https://api.deepseek.com",
            key: (byId("gAiKey") ? byId("gAiKey").value : "").trim(),
            model: (byId("gAiModel") ? byId("gAiModel").value : "").trim() || "deepseek-v4-flash"
        };
        saveConfig(cfg);
        var count = parseInt(byId("gAiCount") ? byId("gAiCount").value : "20", 10) || 20;
        clearLog();
        busy(true);
        addLog("正在调用 DeepSeek AI，通常需要 10~60 秒…", 0.3);
        aiGenerate(topic, count, cfg, function (rows, err) {
            if (err) {
                addLog("失败：" + err);
                alert(err);
            } else {
                resultRows = rows;
                renderResult();
                addLog("AI 已生成 " + rows.length + " 条", 1);
            }
            busy(false);
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initGrabber);
    } else {
        initGrabber();
    }
})();
