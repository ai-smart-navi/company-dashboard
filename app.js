// =====================================================
// 🔍 企業比較ダッシュボード — v2.0
// 責務: State / Persistence / Validation / UI / Chart / Ranking / Filter
// =====================================================

(() => {
    'use strict';

    // ─── CONSTANTS ──────────────────────────────────────
    const STORAGE_KEY = 'company-compare-data';
    const STORAGE_FILTER = 'company-compare-filters';
    const STORAGE_CLICKS = 'company-compare-clicks';
    const STORAGE_THEME = 'compDash_theme';
    const STORAGE_COMPARE = 'company-compare-slots';
    const MAX_COMPARE = 5;

    const METRICS = [
        { key: 'salary', label: '💰 年収', short: '年収' },
        { key: 'wlb', label: '⏰ WLB', short: 'WLB' },
        { key: 'retention', label: '📉 定着率', short: '定着率' },
        { key: 'benefits', label: '🏖️ 福利厚生', short: '福利厚生' },
        { key: 'growth', label: '📈 成長性', short: '成長性' },
        { key: 'training', label: '🎓 研修・教育', short: '研修' },
    ];

    const COLORS = [
        '#6366f1', '#ec4899', '#10b981', '#f97316', '#22d3ee',
        '#a855f7', '#ef4444', '#eab308', '#14b8a6', '#f472b6',
    ];

    // ─── STATE ──────────────────────────────────────────
    let companies = [];
    let compareSlots = []; // IDs of companies in compare slots
    let editingId = null;
    let radarChart = null;
    let sortKey = null;
    let sortAsc = true;

    // ─── DOM REFS ───────────────────────────────────────
    const $ = id => document.getElementById(id);
    const $emptyState = $('emptyState');
    const $mainContent = $('mainContent');
    const $cardsGrid = $('cardsGrid');
    const $tableHeader = $('tableHeader');
    const $tableBody = $('tableBody');
    const $chartLegend = $('chartLegend');
    const $modalOverlay = $('modalOverlay');
    const $modalTitle = $('modalTitle');
    const $companyName = $('companyName');
    const $companyIndustry = $('companyIndustry');
    const $companyMemo = $('companyMemo');
    const $companySourceUrl = $('companySourceUrl');

    // ─── PERSISTENCE ────────────────────────────────────

    function saveData() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(companies));
    }

    function saveCompareSlots() {
        localStorage.setItem(STORAGE_COMPARE, JSON.stringify(compareSlots));
    }

    function loadData() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                companies = JSON.parse(raw);
                // Migration: add new fields to old data
                companies.forEach(c => {
                    if (!c.conditions) c.conditions = {};
                    if (!c.official_url) c.official_url = '';
                    if (!c.sourceUrl) c.sourceUrl = '';
                    if (!c.updatedAt) c.updatedAt = new Date().toISOString().slice(0, 10);
                });
            }
        } catch (e) { companies = []; }

        try {
            const slots = localStorage.getItem(STORAGE_COMPARE);
            if (slots) compareSlots = JSON.parse(slots);
        } catch (e) { compareSlots = []; }
        // Clean invalid slots
        compareSlots = compareSlots.filter(id => companies.some(c => c.id === id));
    }

    // ─── VALIDATION (【7】) ─────────────────────────────

    function validateCompany(c) {
        if (!c || typeof c !== 'object') return null;
        if (!c.name || typeof c.name !== 'string') return null;
        if (!c.scores || typeof c.scores !== 'object') return null;
        const cleaned = {
            id: c.id || Date.now(),
            name: String(c.name).trim(),
            industry: String(c.industry || '').trim(),
            memo: String(c.memo || ''),
            color: c.color || COLORS[0],
            scores: {},
            conditions: c.conditions || {},
            official_url: c.official_url || '',
            sourceUrl: c.sourceUrl || '',
            updatedAt: c.updatedAt || new Date().toISOString().slice(0, 10),
        };
        for (const m of METRICS) {
            const v = parseInt(c.scores[m.key]);
            cleaned.scores[m.key] = isNaN(v) ? 50 : Math.max(1, Math.min(100, v));
        }
        return cleaned;
    }

    // ─── MODAL ──────────────────────────────────────────

    function openModal(company = null) {
        editingId = company ? company.id : null;
        $modalTitle.textContent = company ? '企業を編集' : '企業を追加';
        $companyName.value = company ? company.name : '';
        $companyIndustry.value = company ? (company.industry || '') : '';
        $companyMemo.value = company ? (company.memo || '') : '';
        $companySourceUrl.value = company ? (company.sourceUrl || '') : '';

        METRICS.forEach(m => {
            const slider = $(`slider-${m.key}`);
            const val = company ? company.scores[m.key] : 50;
            slider.value = val;
            const numInput = slider.parentElement.querySelector('.slider-num-input');
            if (numInput) numInput.value = val;
        });

        $modalOverlay.classList.add('open');
        $companyName.style.borderColor = '';
        setTimeout(() => $companyName.focus(), 100);
    }

    function closeModal() {
        $modalOverlay.classList.remove('open');
        editingId = null;
        hideSuggest();
    }

    // ─── AUTOCOMPLETE / SUGGEST (【8】強化) ─────────────

    let $suggestBox = null;

    function createSuggestBox() {
        $suggestBox = document.createElement('div');
        $suggestBox.className = 'suggest-box';
        $suggestBox.style.display = 'none';
        $companyName.parentElement.appendChild($suggestBox);
    }

    // かな変換
    function toKatakana(str) {
        return str.replace(/[\u3041-\u3096]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60));
    }
    function toHiragana(str) {
        return str.replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
    }

    function showSuggest(query) {
        if (!query || query.length < 1) { hideSuggest(); return; }
        const q = query.toLowerCase();
        const qKata = toKatakana(q);
        const qHira = toHiragana(q);

        // Check alias map first
        const aliasMatch = Object.entries(ALIAS_MAP).find(([k]) => k.toLowerCase() === q);

        let results = PRESET_COMPANIES.filter(p => {
            const name = p.name.toLowerCase();
            const ind = p.industry.toLowerCase();
            if (aliasMatch && p.name === aliasMatch[1]) return true;
            return name.includes(q) || ind.includes(q) ||
                name.includes(qKata) || name.includes(qHira) ||
                ind.includes(qKata) || ind.includes(qHira);
        }).slice(0, 10); // 【8】 max 10 results

        if (results.length === 0) { hideSuggest(); return; }

        $suggestBox.innerHTML = results.map(p =>
            `<div class="suggest-item" data-name="${escapeAttr(p.name)}">
                <span class="suggest-name">${highlightMatch(p.name, query)}</span>
                <span class="suggest-industry">${p.industry}</span>
            </div>`
        ).join('');

        $suggestBox.style.display = 'block';

        $suggestBox.querySelectorAll('.suggest-item').forEach(item => {
            item.addEventListener('mousedown', (e) => {
                e.preventDefault();
                applyPreset(item.dataset.name);
                hideSuggest();
            });
        });
    }

    function hideSuggest() {
        if ($suggestBox) $suggestBox.style.display = 'none';
    }

    function applyPreset(name) {
        const preset = PRESET_COMPANIES.find(p => p.name === name);
        if (!preset) return;
        $companyName.value = preset.name;
        $companyIndustry.value = preset.industry;
        METRICS.forEach(m => {
            const slider = $(`slider-${m.key}`);
            slider.value = preset.scores[m.key];
            const numInput = slider.parentElement.querySelector('.slider-num-input');
            if (numInput) numInput.value = preset.scores[m.key];
            slider.dispatchEvent(new Event('input'));
        });
        if (preset.official_url) $companySourceUrl.value = preset.official_url;
    }

    function highlightMatch(text, query) {
        if (!query) return escapeHtml(text);
        const escaped = escapeHtml(text);
        const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        return escaped.replace(regex, '<strong>$1</strong>');
    }

    function escapeAttr(str) { return str.replace(/"/g, '&quot;'); }

    // ─── SAVE FROM MODAL ────────────────────────────────

    function saveFromModal() {
        const name = $companyName.value.trim();
        if (!name) {
            $companyName.style.borderColor = 'var(--danger)';
            $companyName.focus();
            return;
        }

        const scores = {};
        METRICS.forEach(m => {
            scores[m.key] = Math.max(1, Math.min(100, parseInt($(`slider-${m.key}`).value) || 50));
        });

        // Get conditions from preset
        const preset = PRESET_COMPANIES.find(p => p.name === name);

        if (editingId) {
            const c = companies.find(x => x.id === editingId);
            if (c) {
                c.name = name;
                c.industry = $companyIndustry.value.trim();
                c.memo = $companyMemo.value;
                c.sourceUrl = $companySourceUrl.value.trim();
                c.scores = scores;
                c.updatedAt = new Date().toISOString().slice(0, 10);
                if (preset) {
                    c.conditions = preset.conditions || {};
                    if (!c.official_url && preset.official_url) c.official_url = preset.official_url;
                }
            }
        } else {
            const newCompany = {
                id: Date.now(),
                name,
                industry: $companyIndustry.value.trim(),
                memo: $companyMemo.value,
                color: COLORS[companies.length % COLORS.length],
                scores,
                conditions: preset ? preset.conditions : {},
                official_url: preset ? preset.official_url : '',
                sourceUrl: $companySourceUrl.value.trim(),
                updatedAt: new Date().toISOString().slice(0, 10),
            };
            companies.push(newCompany);
            // Auto-add to compare if slots available
            if (compareSlots.length < MAX_COMPARE) {
                compareSlots.push(newCompany.id);
                saveCompareSlots();
            }
        }

        saveData();
        closeModal();
        renderAll();
    }

    function deleteCompany(id) {
        if (!confirm('この企業を削除しますか？')) return;
        companies = companies.filter(c => c.id !== id);
        compareSlots = compareSlots.filter(s => s !== id);
        saveData();
        saveCompareSlots();
        renderAll();
    }

    // ─── SLIDER EVENTS (【9】改善) ───────────────────────

    function initSliders() {
        // Compute industry averages for diff display
        const avgScores = {};
        METRICS.forEach(m => {
            avgScores[m.key] = Math.round(
                PRESET_COMPANIES.reduce((acc, p) => acc + p.scores[m.key], 0) / PRESET_COMPANIES.length
            );
        });

        METRICS.forEach(m => {
            const slider = $(`slider-${m.key}`);
            const display = $(`val-${m.key}`);
            const numInput = slider.parentElement.querySelector('.slider-num-input');

            const updateDisplay = () => {
                const v = parseInt(slider.value);
                const diff = v - avgScores[m.key];
                const diffStr = diff > 0 ? `↑${diff}` : diff < 0 ? `↓${Math.abs(diff)}` : '±0';
                const diffColor = diff > 0 ? 'var(--success)' : diff < 0 ? 'var(--danger)' : 'var(--text-muted)';
                display.innerHTML = `${v} <small style="color:${diffColor};font-size:0.65rem;margin-left:3px">${diffStr}</small> <small style="color:var(--text-muted);font-size:0.65rem">${scoreToRef(m.key, v)}</small>`;

                // Color the slider track
                const pct = ((v - 1) / 99) * 100;
                const col = v >= 70 ? 'var(--success)' : v >= 40 ? 'var(--accent)' : 'var(--danger)';
                slider.style.background = `linear-gradient(to right, ${col} ${pct}%, var(--bg-input) ${pct}%)`;

                if (numInput) numInput.value = v;
            };

            slider.addEventListener('input', updateDisplay);
            if (numInput) {
                numInput.addEventListener('change', () => {
                    let v = parseInt(numInput.value);
                    if (isNaN(v)) v = 50;
                    v = Math.max(1, Math.min(100, v));
                    slider.value = v;
                    numInput.value = v;
                    updateDisplay();
                });
            }
            updateDisplay();
        });
    }

    // ─── RENDER: VISIBILITY ─────────────────────────────

    function updateVisibility() {
        if (companies.length === 0) {
            $emptyState.style.display = 'flex';
            $mainContent.style.display = 'none';
        } else {
            $emptyState.style.display = 'none';
            $mainContent.style.display = 'block';
        }
    }

    // ─── RENDER: COMPARE SLOTS (【4】) ──────────────────

    function renderCompareSlots() {
        const $list = $('slotsList');
        const slotsHTML = [];

        for (let i = 0; i < MAX_COMPARE; i++) {
            const cid = compareSlots[i];
            const c = cid ? companies.find(x => x.id === cid) : null;
            if (c) {
                slotsHTML.push(`<div class="slot filled" style="--slot-color:${c.color}">
                    <span class="slot-dot" style="background:${c.color}"></span>
                    <span class="slot-name">${escapeHtml(c.name)}</span>
                    <button class="slot-remove" onclick="__removeSlot(${c.id})">✕</button>
                </div>`);
            } else {
                slotsHTML.push(`<div class="slot empty">空き</div>`);
            }
        }
        $list.innerHTML = slotsHTML.join('');
    }

    window.__removeSlot = (id) => {
        compareSlots = compareSlots.filter(s => s !== id);
        saveCompareSlots();
        renderAll();
    };

    window.__addToCompare = (id) => {
        if (compareSlots.includes(id)) return;
        if (compareSlots.length >= MAX_COMPARE) {
            if (!confirm(`比較枠が満杯です（${MAX_COMPARE}社）。最後の企業を入れ替えますか？`)) return;
            compareSlots.pop();
        }
        compareSlots.push(id);
        saveCompareSlots();
        renderAll();
    };

    // ─── RENDER: RADAR CHART ────────────────────────────

    function renderRadarChart() {
        const ctx = $('radarChart').getContext('2d');
        const labels = METRICS.map(m => m.short);
        const isLight = document.body.classList.contains('light-mode');

        // Industry average
        const avgData = METRICS.map(m => {
            const sum = PRESET_COMPANIES.reduce((acc, p) => acc + p.scores[m.key], 0);
            return Math.round(sum / PRESET_COMPANIES.length);
        });

        // Use compare slots for chart
        const chartCompanies = compareSlots
            .map(id => companies.find(c => c.id === id))
            .filter(Boolean);

        const datasets = chartCompanies.map(c => ({
            label: c.name,
            data: METRICS.map(m => c.scores[m.key]),
            backgroundColor: c.color + '20',
            borderColor: c.color,
            borderWidth: 2,
            pointBackgroundColor: c.color,
            pointBorderColor: isLight ? '#333' : '#fff',
            pointBorderWidth: 1,
            pointRadius: 4,
            pointHoverRadius: 6,
        }));

        datasets.push({
            label: 'IT業界平均',
            data: avgData,
            backgroundColor: 'transparent',
            borderColor: isLight ? 'rgba(100,100,100,0.5)' : 'rgba(255,255,255,0.3)',
            borderWidth: 2,
            borderDash: [6, 4],
            pointBackgroundColor: isLight ? 'rgba(100,100,100,0.6)' : 'rgba(255,255,255,0.4)',
            pointBorderColor: 'transparent',
            pointRadius: 3,
            pointHoverRadius: 5,
            fill: false,
        });

        if (radarChart) { radarChart.data.datasets = datasets; radarChart.update(); return; }

        radarChart = new Chart(ctx, {
            type: 'radar',
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: true,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(12, 12, 30, 0.9)',
                        titleColor: '#f0f0f5', bodyColor: '#f0f0f5',
                        borderColor: 'rgba(255,255,255,0.1)', borderWidth: 1,
                        padding: 12, cornerRadius: 10,
                        titleFont: { size: 13, weight: 700 }, bodyFont: { size: 12 },
                    },
                },
                scales: {
                    r: {
                        min: 0, max: 100,
                        ticks: {
                            stepSize: 20, display: true,
                            color: isLight ? 'rgba(26,26,46,0.35)' : 'rgba(240,240,245,0.25)',
                            backdropColor: 'transparent', font: { size: 10 },
                        },
                        grid: { color: isLight ? 'rgba(0,0,0,0.08)' : 'rgba(240,240,245,0.08)' },
                        angleLines: { color: isLight ? 'rgba(0,0,0,0.08)' : 'rgba(240,240,245,0.08)' },
                        pointLabels: {
                            color: isLight ? 'rgba(26,26,46,0.75)' : 'rgba(240,240,245,0.7)',
                            font: { size: 13, weight: 600 },
                        },
                    },
                },
                animation: { duration: 600, easing: 'easeOutQuart' },
            },
        });
    }

    function renderChartLegend() {
        const chartCompanies = compareSlots.map(id => companies.find(c => c.id === id)).filter(Boolean);
        $chartLegend.innerHTML = chartCompanies.map(c => `
            <div class="legend-item" data-id="${c.id}">
                <span class="legend-dot" style="background:${c.color}"></span>
                <span>${c.name}</span>
            </div>
        `).join('') + `
            <div class="legend-item" style="cursor:default;">
                <span class="legend-dot" style="background:transparent; border:2px dashed var(--text-muted);"></span>
                <span style="color:var(--text-muted)">IT業界平均</span>
            </div>`;
    }

    // ─── RENDER: TABLE (【6】改善) ───────────────────────

    function renderTable() {
        const headerCells = [
            '<th class="sticky-col" data-sort="name">企業名 <span class="sort-icon">⇅</span></th>',
            ...METRICS.map(m =>
                `<th data-sort="${m.key}">${m.short} <span class="sort-icon">⇅</span></th>`
            ),
            '<th data-sort="avg">総合 <span class="sort-icon">⇅</span></th>',
        ];
        $tableHeader.innerHTML = headerCells.join('');

        let sorted = [...companies];
        if (sortKey) {
            sorted.sort((a, b) => {
                let va, vb;
                if (sortKey === 'name') { va = a.name; vb = b.name; }
                else if (sortKey === 'avg') { va = getAvg(a); vb = getAvg(b); }
                else { va = a.scores[sortKey]; vb = b.scores[sortKey]; }
                if (va < vb) return sortAsc ? -1 : 1;
                if (va > vb) return sortAsc ? 1 : -1;
                return 0;
            });
        }

        $tableBody.innerHTML = sorted.map(c => {
            const avg = getAvg(c);
            const scoreCells = METRICS.map(m => {
                const v = c.scores[m.key];
                const color = getScoreColor(v);
                return `<td>
                    <div class="score-bar">
                        <div class="score-bar-track"><div class="score-bar-fill" style="width:${v}%;background:${color}"></div></div>
                        <span class="score-num">${v}</span>
                        <span class="score-ref">${scoreToRef(m.key, v)}</span>
                    </div>
                </td>`;
            }).join('');

            return `<tr>
                <td class="sticky-col">
                    <div class="table-company-name">
                        <span class="table-color-dot" style="background:${c.color}"></span>
                        ${escapeHtml(c.name)}
                    </div>
                </td>
                ${scoreCells}
                <td><span class="score-num" style="color:var(--accent)">${avg}</span></td>
            </tr>`;
        }).join('');

        $tableHeader.querySelectorAll('th[data-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const key = th.dataset.sort;
                if (sortKey === key) sortAsc = !sortAsc;
                else { sortKey = key; sortAsc = false; }
                renderTable();
            });
        });
    }

    function getAvg(company) {
        const sum = METRICS.reduce((acc, m) => acc + company.scores[m.key], 0);
        return Math.round(sum / METRICS.length);
    }

    function getScoreColor(v) {
        if (v >= 80) return '#10b981'; if (v >= 60) return '#6366f1';
        if (v >= 40) return '#f97316'; return '#ef4444';
    }

    // ─── SCORE → REAL-WORLD REFERENCE ───────────────────

    function scoreToRef(key, v) {
        switch (key) {
            case 'salary':
                if (v >= 98) return '~2,000万+'; if (v >= 92) return '~1,200万';
                if (v >= 85) return '~1,000万'; if (v >= 80) return '~850万';
                if (v >= 72) return '~700万'; if (v >= 65) return '~600万';
                if (v >= 58) return '~500万'; if (v >= 50) return '~480万';
                if (v >= 42) return '~420万'; if (v >= 35) return '~380万';
                return '~300万';
            case 'wlb':
                if (v >= 80) return '残業ほぼ無'; if (v >= 68) return '月~15h';
                if (v >= 60) return '月~25h'; if (v >= 50) return '月~35h';
                if (v >= 42) return '月~45h'; return '月50h+';
            case 'retention':
                if (v >= 85) return '離職率~2%'; if (v >= 75) return '離職率~5%';
                if (v >= 65) return '離職率~8%'; if (v >= 55) return '離職率~13%';
                if (v >= 45) return '離職率~18%'; return '離職率20%+';
            case 'benefits': return v >= 85 ? '非常に充実' : v >= 70 ? '充実' : v >= 55 ? '普通' : '少ない';
            case 'growth':
                if (v >= 90) return '急成長'; if (v >= 75) return '高成長';
                if (v >= 60) return '成長中'; if (v >= 45) return '安定';
                return '横ばい';
            case 'training': return v >= 85 ? '非常に充実' : v >= 70 ? '充実' : v >= 55 ? '普通' : '少ない';
            default: return '';
        }
    }

    // ─── CONDITION CHECK (【1】フィルタ) ─────────────────

    function getFilters() {
        return {
            noTransfer: $('filterNoTransfer')?.checked || false,
            remote: $('filterRemote')?.checked || false,
            location: $('filterLocation')?.value || '',
            overtime: parseInt($('filterOvertime')?.value) || 80,
        };
    }

    function checkConditions(company, filters) {
        const cond = company.conditions || {};
        if (filters.noTransfer && cond.noTransfer === false) return false;
        if (filters.remote && cond.remote === false) return false;
        if (filters.location && cond.location) {
            const loc = cond.location;
            if (filters.location === '東京' && loc !== '東京') return false;
            if (filters.location === '関東' && !['東京', '関東', '千葉', '神奈川', '埼玉'].includes(loc)) return false;
            if (filters.location === '関西' && !['関西', '大阪', '京都', '神戸'].includes(loc)) return false;
        }
        if (cond.overtime != null && cond.overtime > filters.overtime) return false;
        return true;
    }

    function getConditionTags(company) {
        const cond = company.conditions || {};
        const tags = [];
        if (cond.noTransfer === true) tags.push({ icon: '✔', text: '転勤なし', ok: true });
        else if (cond.noTransfer === false) tags.push({ icon: '✕', text: '転勤あり', ok: false });
        if (cond.remote === true) tags.push({ icon: '✔', text: 'リモート可', ok: true });
        else if (cond.remote === false) tags.push({ icon: '✕', text: 'リモート不可', ok: false });
        if (cond.location) tags.push({ icon: '📍', text: cond.location, ok: true });
        if (cond.overtime != null) tags.push({ icon: '⏰', text: `残業${cond.overtime}h`, ok: cond.overtime <= 30 });
        // Score-based tags
        if (company.scores.salary >= 80) tags.push({ icon: '💰', text: '高年収', ok: true });
        if (company.scores.wlb >= 70) tags.push({ icon: '⚖️', text: 'WLB良', ok: true });
        return tags;
    }

    // ─── RENDER: CARDS (【5】条件タグ + アフィリエイト) ──

    function renderCards() {
        const filters = getFilters();
        $cardsGrid.innerHTML = companies.map((c, i) => {
            const avg = getAvg(c);
            const meetsConditions = checkConditions(c, filters);
            const tags = getConditionTags(c);
            const isInCompare = compareSlots.includes(c.id);

            const scoreItems = METRICS.map(m =>
                `<div class="card-score-item">
                    <span class="card-score-label">${m.short}</span>
                    <span class="card-score-ref">${scoreToRef(m.key, c.scores[m.key])}</span>
                    <span class="card-score-value">${c.scores[m.key]}</span>
                </div>`
            ).join('');

            const tagHTML = tags.length > 0 ? `<div class="card-tags">${tags.map(t =>
                `<span class="card-tag ${t.ok ? 'tag-ok' : 'tag-warn'}">${t.icon} ${t.text}</span>`
            ).join('')}</div>` : '';

            // Affiliate links
            let linksHTML = '';
            const links = [];
            if (c.official_url) links.push(`<a href="${escapeAttr(c.official_url)}" target="_blank" rel="noopener" class="card-link" onclick="__trackClick('${c.id}','official')">🌐 公式</a>`);
            if (links.length > 0) linksHTML = `<div class="card-links">${links.join('')}</div>`;

            const condBadge = !meetsConditions ? '<span class="cond-badge warn">⚠ 条件未達</span>' : '';
            const refBadge = '<span class="cond-badge ref">参考値</span>';

            return `<div class="company-card ${!meetsConditions ? 'card-dimmed' : ''}" style="--card-color:${c.color}; animation-delay:${i * 0.06}s">
                <div class="card-top">
                    <div>
                        <div class="card-company-name">
                            <span class="table-color-dot" style="background:${c.color}"></span>
                            ${escapeHtml(c.name)} ${condBadge} ${refBadge}
                        </div>
                        <div class="card-industry">${c.industry || ''} ${c.updatedAt ? `<span class="card-date">📅 ${c.updatedAt}</span>` : ''}</div>
                    </div>
                    <div class="card-actions">
                        <button class="btn btn-ghost btn-sm ${isInCompare ? 'btn-active' : ''}" onclick="${isInCompare ? `__removeSlot(${c.id})` : `__addToCompare(${c.id})`}" title="${isInCompare ? '比較から外す' : '比較に追加'}">
                            ${isInCompare ? '📊✓' : '📊+'}
                        </button>
                        <button class="btn btn-ghost btn-sm" onclick="__editCompany(${c.id})">✏️</button>
                        <button class="btn btn-ghost btn-sm" onclick="__deleteCompany(${c.id})">🗑️</button>
                    </div>
                </div>
                ${tagHTML}
                <div class="card-scores">${scoreItems}</div>
                <div class="card-avg">
                    <span class="card-avg-label">総合スコア</span>
                    <span class="card-avg-value">${avg}</span>
                </div>
                ${linksHTML}
                ${c.memo ? `<div class="card-memo">${escapeHtml(c.memo)}</div>` : ''}
            </div>`;
        }).join('');
    }

    function escapeHtml(str) {
        const d = document.createElement('div');
        d.textContent = str;
        return d.innerHTML;
    }

    // ─── RENDER ALL ─────────────────────────────────────

    function renderAll() {
        updateVisibility();
        if (companies.length === 0) return;
        renderCompareSlots();
        renderRadarChart();
        renderChartLegend();
        renderTable();
        renderCards();
    }

    // ─── RENDER: RANKING (【2】改善) ─────────────────────

    function renderRanking() {
        const $list = $('rankingList');
        if (!$list || companies.length === 0) {
            if ($list) $list.innerHTML = '<div class="ranking-empty">企業を追加すると、ここにおすすめランキングが表示されます。</div>';
            return;
        }

        const filters = getFilters();
        const p1 = $('prio1').value;
        const p2 = $('prio2').value;
        const p3 = $('prio3').value;
        const weights = {};
        METRICS.forEach(m => weights[m.key] = 1.0);
        weights[p1] = 3.0;
        weights[p2] = Math.max(weights[p2], 2.0);
        weights[p3] = Math.max(weights[p3], 1.5);

        // ① Filter, ② Weighted score, ③ Tiebreak by avg
        const ranked = companies.map(c => {
            const meets = checkConditions(c, filters);
            let total = 0, wSum = 0;
            METRICS.forEach(m => { total += c.scores[m.key] * weights[m.key]; wSum += weights[m.key]; });
            return { company: c, weightedScore: Math.round(total / wSum * 10) / 10, avg: getAvg(c), meets };
        });

        const passing = ranked.filter(r => r.meets).sort((a, b) => b.weightedScore - a.weightedScore || b.avg - a.avg);
        const failing = ranked.filter(r => !r.meets).sort((a, b) => b.weightedScore - a.weightedScore);

        const buildItem = (r, i, dimmed) => {
            const c = r.company;
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`;
            const medalClass = i < 3 && !dimmed ? 'rank-medal' : 'rank-num';
            const metricLabel = (key) => METRICS.find(m => m.key === key)?.short || key;

            const keyScores = [p1, p2, p3].map(key => {
                const v = c.scores[key];
                return `<span class="rank-key-score"><span class="rank-key-label">${metricLabel(key)}</span> <strong>${v}</strong> <small>${scoreToRef(key, v)}</small></span>`;
            }).join('');

            return `<div class="ranking-item ${dimmed ? 'rank-dimmed' : ''}" style="--rank-color:${c.color}; animation-delay:${i * 0.05}s">
                <div class="${medalClass}">${medal}</div>
                <div class="rank-info">
                    <div class="rank-company">
                        <span class="table-color-dot" style="background:${c.color}"></span>
                        ${escapeHtml(c.name)}
                        ${c.industry ? `<span class="rank-industry">${escapeHtml(c.industry)}</span>` : ''}
                        ${dimmed ? '<span class="cond-badge warn" style="margin-left:6px">⚠条件未達</span>' : ''}
                    </div>
                    <div class="rank-key-scores">${keyScores}</div>
                </div>
                <div class="rank-score">
                    <div class="rank-score-value">${r.weightedScore}</div>
                    <div class="rank-score-label">重み付き</div>
                </div>
            </div>`;
        };

        let html = passing.map((r, i) => buildItem(r, i, false)).join('');
        if (failing.length > 0) {
            html += '<div class="rank-divider">── 以下 条件未達 ──</div>';
            html += failing.map((r, i) => buildItem(r, passing.length + i, true)).join('');
        }
        $list.innerHTML = html || '<div class="ranking-empty">条件に合致する企業がありません。</div>';
    }

    // Priority + filter change listeners
    ['prio1', 'prio2', 'prio3', 'filterNoTransfer', 'filterRemote', 'filterLocation'].forEach(id => {
        $(id)?.addEventListener('change', () => { renderRanking(); renderCards(); });
    });
    const $filterOvertime = $('filterOvertime');
    const $filterOvertimeVal = $('filterOvertimeVal');
    if ($filterOvertime) {
        $filterOvertime.addEventListener('input', () => {
            $filterOvertimeVal.textContent = $filterOvertime.value;
            renderRanking();
            renderCards();
        });
    }

    // ─── VIEW TABS ──────────────────────────────────────

    document.querySelectorAll('.view-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.view-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            const view = tab.dataset.view;
            $('viewRadar').style.display = view === 'radar' ? '' : 'none';
            $('viewTable').style.display = view === 'table' ? '' : 'none';
            $('viewRanking').style.display = view === 'ranking' ? '' : 'none';
            $('viewGuide').style.display = view === 'guide' ? '' : 'none';
            if (view === 'ranking') renderRanking();
        });
    });

    // ─── EXPORT / IMPORT (【7】安全性) ──────────────────

    function exportData() {
        const blob = new Blob([JSON.stringify(companies, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `企業比較データ_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
    }

    function importData() {
        $('fileInput').click();
    }

    $('fileInput').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const data = JSON.parse(ev.target.result);
                if (!Array.isArray(data)) throw new Error('配列形式ではありません');
                let imported = 0, skipped = 0;
                const validated = [];
                data.forEach((c, i) => {
                    const v = validateCompany(c);
                    if (v) { v.color = COLORS[i % COLORS.length]; validated.push(v); imported++; }
                    else { skipped++; }
                });
                companies = validated;
                compareSlots = companies.slice(0, MAX_COMPARE).map(c => c.id);
                saveData();
                saveCompareSlots();
                renderAll();
                alert(`✅ ${imported}社を読み込みました${skipped > 0 ? `（${skipped}件スキップ）` : ''}！`);
            } catch (err) {
                alert(`❌ 読み込みエラー: ${err.message}`);
            }
        };
        reader.readAsText(file);
        e.target.value = '';
    });

    // ─── EVENT LISTENERS ────────────────────────────────

    $('addCompanyBtn').addEventListener('click', () => openModal());
    $('emptyAddBtn').addEventListener('click', () => openModal());
    $('modalClose').addEventListener('click', closeModal);
    $('modalCancel').addEventListener('click', closeModal);
    $('modalSave').addEventListener('click', saveFromModal);
    $modalOverlay.addEventListener('click', (e) => { if (e.target === $modalOverlay) closeModal(); });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if ($modalOverlay.classList.contains('open')) closeModal();
            const $info = $('infoOverlay');
            if ($info.classList.contains('open')) $info.classList.remove('open');
        }
    });

    $('exportBtn').addEventListener('click', exportData);
    $('importBtn').addEventListener('click', importData);
    $('resetBtn').addEventListener('click', () => {
        if (!confirm('⚠ すべての企業データをリセットしますか？この操作は取り消せません。')) return;
        companies = [];
        compareSlots = [];
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(STORAGE_COMPARE);
        if (radarChart) { radarChart.destroy(); radarChart = null; }
        renderAll();
    });

    // Info panel
    const $infoOverlay = $('infoOverlay');
    $('infoBtn').addEventListener('click', () => $infoOverlay.classList.add('open'));
    $('infoClose').addEventListener('click', () => $infoOverlay.classList.remove('open'));
    $infoOverlay.addEventListener('click', (e) => { if (e.target === $infoOverlay) $infoOverlay.classList.remove('open'); });

    // Name input - suggest
    $companyName.addEventListener('input', () => {
        $companyName.style.borderColor = '';
        showSuggest($companyName.value.trim());
    });
    $companyName.addEventListener('blur', () => setTimeout(hideSuggest, 200));

    // Click tracking (【4】affiliate)
    window.__trackClick = (companyId, type) => {
        try {
            const clicks = JSON.parse(localStorage.getItem(STORAGE_CLICKS) || '{}');
            const key = `${companyId}_${type}`;
            clicks[key] = (clicks[key] || 0) + 1;
            localStorage.setItem(STORAGE_CLICKS, JSON.stringify(clicks));
        } catch (e) { }
    };

    // Global edit/delete
    window.__editCompany = (id) => {
        const c = companies.find(x => x.id === id);
        if (c) openModal(c);
    };
    window.__deleteCompany = (id) => deleteCompany(id);

    // ─── THEME TOGGLE ──────────────────────────────────

    const $themeBtn = $('themeToggle');

    function applyTheme(light) {
        if (light) {
            document.body.classList.add('light-mode');
            $themeBtn.innerHTML = '☀️ <span class="btn-label">ライト</span>';
        } else {
            document.body.classList.remove('light-mode');
            $themeBtn.innerHTML = '🌙 <span class="btn-label">ダーク</span>';
        }
        if (radarChart) { radarChart.destroy(); radarChart = null; }
        if (companies.length > 0) renderRadarChart();
    }

    $themeBtn.addEventListener('click', () => {
        const isLight = !document.body.classList.contains('light-mode');
        localStorage.setItem(STORAGE_THEME, isLight ? 'light' : 'dark');
        applyTheme(isLight);
    });

    // ─── INIT ───────────────────────────────────────────

    function init() {
        if (localStorage.getItem(STORAGE_THEME) === 'light') applyTheme(true);
        loadData();
        initSliders();
        createSuggestBox();
        renderAll();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
