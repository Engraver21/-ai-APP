/*
 * 知识点记忆助手 - 核心逻辑（浏览器与 Node 通用）
 * 记忆算法：FSRS-4.5 遗忘曲线 + 与桌面版一致的间隔重复排程。
 */
(function (global) {
    "use strict";

    var FSRS_FACTOR = 19 / 81;

    function pad(n) {
        return n < 10 ? "0" + n : "" + n;
    }

    function toISO(d) {
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    function todayISO() {
        return toISO(new Date());
    }

    function nowStamp() {
        return new Date().toISOString().slice(0, 19);
    }

    function uid() {
        return "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
    }

    /** FSRS-4.5 遗忘曲线：R(t) = (1 + 19/81 * t/S) ^ -0.5 */
    function fsrsRetention(tDays, stabilityDays) {
        if (!stabilityDays || stabilityDays <= 0) {
            return 1.0;
        }
        return Math.pow(1 + FSRS_FACTOR * Math.max(0, tDays) / stabilityDays, -0.5);
    }

    function createCard(front, back, category) {
        var t = todayISO();
        return {
            id: Date.now(),
            front: String(front || ""),
            back: String(back || ""),
            category: String(category || ""),
            status: "new",
            reps: 0,
            ease: 2.5,
            interval: 0,
            due: t,
            lapses: 0,
            created: t,
            last: "",
            uuid: uid(),
            updated: nowStamp()
        };
    }

    function addDays(date, days) {
        var d = new Date(date.getTime() + days * 86400000);
        return d;
    }

    /** 0忘记 1模糊 2认识 3记住（与桌面版一致） */
    function applyRating(card, rating) {
        var ease = card.ease || 2.5;
        var interval = card.interval || 0;
        var reps = card.reps || 0;
        var dueDays;

        if (rating === 0) {
            reps = 0;
            ease = Math.max(1.3, ease - 0.20);
            interval = 0;
            dueDays = 0;
            card.status = "learning";
        } else if (rating === 1) {
            reps += 1;
            ease = Math.max(1.3, ease - 0.10);
            interval = 1;
            dueDays = 1;
            card.status = "learning";
        } else if (rating === 2) {
            reps += 1;
            if (reps === 1) {
                interval = 1;
            } else if (reps === 2) {
                interval = 3;
            } else {
                interval = Math.max(1, Math.round(interval * ease));
            }
            dueDays = interval;
            card.status = "review";
        } else {
            reps += 1;
            if (reps === 1) {
                interval = 1;
            } else if (reps === 2) {
                interval = 7;
            } else {
                interval = Math.max(1, Math.round(interval * ease * 1.3));
            }
            ease = Math.min(3.0, ease + 0.15);
            dueDays = interval;
            card.status = "review";
        }

        card.reps = reps;
        card.ease = Math.round(ease * 100) / 100;
        card.interval = interval;
        card.due = toISO(addDays(new Date(), dueDays));
        card.last = todayISO();
        card.updated = nowStamp();
        return card;
    }

    function inCategory(card, cat) {
        if (!cat || cat === "全部") {
            return true;
        }
        if (cat === "未分类") {
            return !card.category;
        }
        return card.category === cat;
    }

    function todayRemaining(cards, dailyLog, settings, cat) {
        var t = todayISO();
        var log = (dailyLog && dailyLog[t]) || { new: 0, review: 0, forgot: 0 };
        var remainingNew = Math.max(0, (settings.dailyNew || 20) - (log.new || 0));
        var newDue = Math.min(
            remainingNew,
            cards.filter(function (c) {
                return c.status === "new" && inCategory(c, cat);
            }).length
        );
        var reviewDue = cards.filter(function (c) {
            return (c.status === "learning" || c.status === "review") &&
                (c.due || t) <= t &&
                c.last !== t &&
                inCategory(c, cat);
        }).length;
        return { newDue: newDue, reviewDue: reviewDue };
    }

    function targetMet(cards, dailyLog, settings, cat) {
        var r = todayRemaining(cards, dailyLog, settings, cat);
        return r.newDue === 0 && r.reviewDue === 0;
    }

    function calcStreak(checkins, today) {
        var set = {};
        (checkins || []).forEach(function (d) {
            set[d] = true;
        });
        var d = new Date(today || todayISO());
        if (!set[toISO(d)]) {
            d.setDate(d.getDate() - 1);
        }
        var streak = 0;
        while (set[toISO(d)]) {
            streak += 1;
            d.setDate(d.getDate() - 1);
        }
        return streak;
    }

    /** 同步合并：按 uuid 去重，时间戳新的胜出；分类取并集；删除的移除 */
    function mergeSyncData(local, remote) {
        var cards = {};
        (remote.cards || []).forEach(function (c) {
            if (c && c.uuid) {
                cards[c.uuid] = c;
            }
        });
        (local.cards || []).forEach(function (c) {
            if (!c || !c.uuid) {
                return;
            }
            var old = cards[c.uuid];
            if (!old || (c.updated || "") > (old.updated || "")) {
                cards[c.uuid] = c;
            }
        });
        var deleted = {};
        (remote.deleted || []).concat(local.deleted || []).forEach(function (u) {
            deleted[u] = true;
        });
        Object.keys(deleted).forEach(function (u) {
            delete cards[u];
        });
        var categories = [];
        (remote.categories || []).concat(local.categories || []).forEach(function (c) {
            if (typeof c === "string" && c && categories.indexOf(c) < 0) {
                categories.push(c);
            }
        });
        return {
            cards: Object.keys(cards).map(function (u) {
                return cards[u];
            }),
            categories: categories,
            deleted: Object.keys(deleted)
        };
    }

    function normalizeCards(cards) {
        (cards || []).forEach(function (c) {
            if (!c.uuid) {
                c.uuid = uid();
            }
            if (!c.updated) {
                c.updated = c.created || todayISO();
            }
            if (c.category === undefined || c.category === null) {
                c.category = "";
            }
        });
        return cards || [];
    }

    function stats(cards, dailyLog, checkins) {
        var t = todayISO();
        var log = (dailyLog && dailyLog[t]) || {};
        var days = Object.keys(dailyLog || {});
        var forgot = 0;
        days.forEach(function (d) {
            forgot += (dailyLog[d].forgot || 0);
        });
        return {
            total: cards.length,
            mastered: cards.filter(function (c) {
                return c.status === "review" && (c.interval || 0) >= 21;
            }).length,
            learning: cards.filter(function (c) {
                return c.status === "learning";
            }).length,
            todo: cards.filter(function (c) {
                return c.status === "new";
            }).length,
            days: days.length,
            todayNew: log.new || 0,
            todayReview: log.review || 0,
            forgot: forgot,
            checkins: (checkins || []).length,
            streak: calcStreak(checkins, t)
        };
    }

    /** 已学卡片的稳定度列表（供遗忘曲线） */
    function stabilities(cards) {
        var out = [];
        (cards || []).forEach(function (c) {
            if ((c.status === "learning" || c.status === "review") && (c.reps || 0) > 0) {
                out.push(Math.max(1, c.interval || 0));
            }
        });
        return out;
    }

    function buildSyncPayload(state) {
        return {
            cards: state.cards,
            categories: state.categories,
            deleted: (state.meta && state.meta.deleted) || []
        };
    }

    var api = {
        fsrsRetention: fsrsRetention,
        todayISO: todayISO,
        nowStamp: nowStamp,
        createCard: createCard,
        applyRating: applyRating,
        inCategory: inCategory,
        todayRemaining: todayRemaining,
        targetMet: targetMet,
        calcStreak: calcStreak,
        mergeSyncData: mergeSyncData,
        normalizeCards: normalizeCards,
        stats: stats,
        stabilities: stabilities,
        buildSyncPayload: buildSyncPayload
    };

    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    } else {
        global.KM = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
