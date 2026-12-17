import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const MAX_SLOTS = 8;
const OUTPUT_MODES = ["separate", "combined"];
const LEGACY_WIDGET_COUNT = 2 + MAX_SLOTS * 4;
const PLACEHOLDER_LABEL = "Select the Wildcard to add to the text";
const PREVIEW_LIMIT = 20;
const MAX_RENDER_ROWS = 500;
const LIST_TTL_MS = 1500;
const PREVIEW_TTL_MS = 30000;
const PREVIEW_CACHE_MAX = 256;

let wildcardsList = [];

let listRequest = null;
let listLoadedAt = 0;

function loadWildcards() {
    if (listRequest) return listRequest;
    if (Date.now() - listLoadedAt < LIST_TTL_MS) return Promise.resolve();
    listRequest = fetchWildcardList().then((loaded) => {
        if (loaded) listLoadedAt = Date.now();
    }).finally(() => { listRequest = null; });
    return listRequest;
}

async function fetchWildcardList() {
    try {
        const res = await api.fetchApi("/multi_wildcard_slot/list");
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.wildcards)) {
                wildcardsList = data.wildcards;
                return true;
            }
        }
    } catch {
        // fallback below
    }

    try {
        const listRes = await api.fetchApi("/impact/wildcards/list");
        if (listRes.ok) {
            const listData = await listRes.json();
            if (Array.isArray(listData.data)) {
                wildcardsList = listData.data;
                return true;
            }
        }
        return false;
    } catch (err) {
        console.warn("[MultiWildcardSlot] Failed to load wildcard list:", err);
        return false;
    }
}

// Fetch only when opening the wildcard picker, not for unrelated executions.

// 서브그래프 경로("부모ID:자식ID")까지 추적해 노드를 찾는 함수
function nodeOfId(id) {
    let graph = app.graph;
    let node = null;
    for (const part of String(id).split(":")) {
        if (!graph) return null;
        node = graph.getNodeById?.(part) ?? graph.getNodeById?.(Number(part));
        if (!node && graph._nodes_by_id) {
            node = graph._nodes_by_id[part] ?? graph._nodes_by_id[Number(part)];
        }
        graph = node?.subgraph;
    }
    return node;
}

function applyFeedback(detail) {
    if (!detail) return;
    const node = nodeOfId(detail.node_id);
    if (node?.comfyClass !== "MultiWildcardSlotProcessor" || !Array.isArray(node.widgets)) return;
    const widget = node.widgets.find((w) => w.name === detail.widget_name);
    if (widget) {
        widget.value = detail.value;
        if (
            widget.inputEl &&
            typeof detail.value === "string" &&
            widget.inputEl.value !== detail.value
        ) {
            widget.inputEl.value = detail.value;
        }
        node.setDirtyCanvas?.(true, true);
        app.canvas?.setDirty(true, true);
    }
}

api.addEventListener("multi-wildcard-feedback", (event) => applyFeedback(event?.detail));
api.addEventListener("executed", (event) => {
    const detail = event?.detail;
    const updates = detail?.output?.multi_wildcard_feedback;
    if (!Array.isArray(updates)) return;
    for (const widgets of updates) {
        if (!widgets || typeof widgets !== "object") continue;
        for (const [widget_name, value] of Object.entries(widgets)) {
            applyFeedback({ node_id: detail.node, widget_name, value });
        }
    }
});

// ---------------------------------------------------------------------------
// 20개 항목 호버 프리뷰 팝업 (번호 없음)
// ---------------------------------------------------------------------------
const previewCache = new Map();
let previewEl = null;
let previewTimer = null;
let lastPreviewTag = null;
let previewRequestId = 0;
let previewController = null;

function getCachedPreview(tag) {
    const entry = previewCache.get(tag);
    if (!entry) return null;
    previewCache.delete(tag);
    if (Date.now() >= entry.expiresAt) return null;
    previewCache.set(tag, entry); // Most recently used.
    return entry.data;
}

function cachePreview(tag, data) {
    previewCache.delete(tag);
    previewCache.set(tag, { data, expiresAt: Date.now() + PREVIEW_TTL_MS });
    while (previewCache.size > PREVIEW_CACHE_MAX) {
        previewCache.delete(previewCache.keys().next().value);
    }
}

function ensurePreviewElement() {
    if (previewEl) return previewEl;
    const el = document.createElement("div");
    el.id = "multi-wildcard-hover-preview";
    Object.assign(el.style, {
        position: "fixed",
        zIndex: "100002",
        pointerEvents: "none",
        display: "none",
        maxWidth: "420px",
        maxHeight: "70vh",
        overflow: "hidden",
        padding: "8px 10px",
        borderRadius: "6px",
        background: "rgba(22, 22, 26, 0.97)",
        color: "#e6e6eb",
        border: "1px solid rgba(255, 255, 255, 0.16)",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.55)",
        fontSize: "12px",
        lineHeight: "1.45",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
    });
    document.body.appendChild(el);
    previewEl = el;
    return el;
}

function hidePreview() {
    clearTimeout(previewTimer);
    previewRequestId++;
    previewController?.abort();
    previewController = null;
    lastPreviewTag = null;
    if (previewEl) previewEl.style.display = "none";
}

function positionPreview(menuRect, itemRect) {
    const el = ensurePreviewElement();
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = el.getBoundingClientRect();

    let left = menuRect.right + pad;
    if (left + rect.width > vw - pad) {
        left = Math.max(pad, menuRect.left - rect.width - pad);
    }
    let top = itemRect.top;
    if (top + rect.height > vh - pad) {
        top = Math.max(pad, vh - rect.height - pad);
    }
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
}

function renderPreviewData(data, menuRect, itemRect) {
    const el = ensurePreviewElement();
    if (!data || !Array.isArray(data.items) || data.items.length === 0) {
        el.textContent = `${data?.tag || ""}\n(항목 없음)`;
    } else {
        const header = `${data.tag} (${data.total}개)\n${"─".repeat(26)}\n`;
        const body = data.items.join("\n");
        const tail = data.truncated ? `\n... 외 ${data.total - data.items.length}개` : "";
        el.textContent = header + body + tail;
    }
    el.style.display = "block";
    positionPreview(menuRect, itemRect);
}

function showPreviewForItem(tag, menuEl, itemEl) {
    if (!tag) {
        hidePreview();
        return;
    }
    if (tag === lastPreviewTag && previewEl?.style.display === "block") {
        positionPreview(menuEl.getBoundingClientRect(), itemEl.getBoundingClientRect());
        return;
    }
    hidePreview();
    lastPreviewTag = tag;
    const requestId = previewRequestId;
    const cached = getCachedPreview(tag);
    if (cached) {
        renderPreviewData(
            cached,
            menuEl.getBoundingClientRect(),
            itemEl.getBoundingClientRect()
        );
        return;
    }

    previewTimer = setTimeout(async () => {
        const controller = new AbortController();
        previewController = controller;
        try {
            const resp = await api.fetchApi(
                `/multi_wildcard_slot/preview?tag=${encodeURIComponent(tag)}&limit=${PREVIEW_LIMIT}`,
                { signal: controller.signal }
            );
            if (!resp.ok) return;
            const data = await resp.json();
            if (requestId !== previewRequestId) return;
            cachePreview(tag, data);
            if (lastPreviewTag === tag && document.contains(itemEl)) {
                renderPreviewData(
                    data,
                    menuEl.getBoundingClientRect(),
                    itemEl.getBoundingClientRect()
                );
            }
        } catch (err) {
            if (err?.name !== "AbortError") console.debug("[MultiWildcardSlot] Preview unavailable:", err);
        } finally {
            if (previewController === controller) previewController = null;
        }
    }, 50);
}

// ---------------------------------------------------------------------------
// 폴더 트리 + Filter list 검색 팝업
// ---------------------------------------------------------------------------
function buildWildcardTree(tags) {
    const root = { name: "", path: "", folders: new Map(), files: [] };
    for (const tag of tags) {
        const raw =
            tag.startsWith("__") && tag.endsWith("__") && tag.length > 4
                ? tag.slice(2, -2)
                : tag;
        const parts = raw.split("/").filter(Boolean);
        if (parts.length === 0) continue;

        let curr = root;
        for (let idx = 0; idx < parts.length - 1; idx++) {
            const seg = parts[idx];
            const nextPath = curr.path ? `${curr.path}/${seg}` : seg;
            if (!curr.folders.has(seg)) {
                curr.folders.set(seg, {
                    name: seg,
                    path: nextPath,
                    folders: new Map(),
                    files: [],
                });
            }
            curr = curr.folders.get(seg);
        }

        const leafName = parts[parts.length - 1];
        curr.files.push({
            name: leafName,
            tag,
            searchKey: raw.toLowerCase(),
        });
    }
    return root;
}

const naturalCmp = (a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

function filterTreeNode(node, tokens) {
    if (tokens.length === 0) return node;

    const matchedFiles = node.files.filter((f) =>
        tokens.every((t) => f.searchKey.includes(t))
    );
    const matchedFolders = new Map();
    for (const [k, child] of node.folders.entries()) {
        const sub = filterTreeNode(child, tokens);
        if (sub) matchedFolders.set(k, sub);
    }

    if (matchedFiles.length === 0 && matchedFolders.size === 0) {
        return null;
    }
    return {
        name: node.name,
        path: node.path,
        folders: matchedFolders,
        files: matchedFiles,
    };
}

let activeMenuEl = null;
let activeMenuWidget = null;
let activeOutsideCleanup = null;
let lastClosedWidget = null;
let lastClosedAt = 0;
let menuRequestId = 0;

function closeTreeMenu() {
    menuRequestId++;
    hidePreview();
    if (activeOutsideCleanup) {
        activeOutsideCleanup();
        activeOutsideCleanup = null;
    }
    if (activeMenuWidget) {
        lastClosedWidget = activeMenuWidget;
        lastClosedAt = Date.now();
    }
    if (activeMenuEl) {
        activeMenuEl.remove();
        activeMenuEl = null;
    }
    activeMenuWidget = null;
}

async function openWildcardTreeMenu(anchorX, anchorY, widget, onSelect) {
    if (activeMenuEl && activeMenuWidget === widget) {
        closeTreeMenu();
        return;
    }
    if (lastClosedWidget === widget && Date.now() - lastClosedAt < 250) {
        lastClosedWidget = null;
        return;
    }
    closeTreeMenu();

    const requestId = menuRequestId;
    await loadWildcards();
    if (requestId !== menuRequestId) return;

    const fullTree = buildWildcardTree(wildcardsList);
    const expandedPaths = new Set();

    const menu = document.createElement("div");
    menu.className = "multi-wildcard-tree-menu";
    Object.assign(menu.style, {
        position: "fixed",
        zIndex: "100001",
        width: "290px",
        maxHeight: "500px",
        display: "flex",
        flexDirection: "column",
        background: "#1c1c1e",
        color: "#d4d4d8",
        border: "1px solid #3f3f46",
        borderRadius: "4px",
        boxShadow: "0 8px 28px rgba(0, 0, 0, 0.65)",
        fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
        fontSize: "13px",
        userSelect: "none",
        overflow: "hidden",
    });

    const headerWrap = document.createElement("div");
    Object.assign(headerWrap.style, {
        flexShrink: "0",
        padding: "5px 6px",
        borderBottom: "1px solid #2e2e33",
        background: "#18181b",
    });

    const filterInput = document.createElement("input");
    filterInput.type = "text";
    filterInput.placeholder = "Filter list";
    Object.assign(filterInput.style, {
        width: "100%",
        boxSizing: "border-box",
        padding: "5px 8px",
        background: "#27272a",
        color: "#f4f4f5",
        border: "1px solid #a1a1aa",
        borderRadius: "3px",
        outline: "none",
        fontSize: "13px",
    });
    headerWrap.appendChild(filterInput);
    menu.appendChild(headerWrap);

    const listWrap = document.createElement("div");
    Object.assign(listWrap.style, {
        overflowY: "auto",
        overflowX: "hidden",
        flex: "1 1 auto",
        minHeight: "0",
        padding: "3px 0",
    });
    menu.appendChild(listWrap);

    const stopEvt = (e) => e.stopPropagation();
    menu.addEventListener("pointerdown", stopEvt);
    menu.addEventListener("mousedown", stopEvt);
    menu.addEventListener("wheel", stopEvt, { passive: true });
    menu.addEventListener("mouseleave", hidePreview);

    let currentLeft = null;
    let currentTop = null;

    const repositionMenu = () => {
        const pad = 8;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        menu.style.maxHeight = `${Math.max(180, Math.min(520, vh - pad * 2))}px`;

        const rect = menu.getBoundingClientRect();
        if (currentLeft === null) currentLeft = anchorX;
        if (currentTop === null) currentTop = anchorY + 4;

        if (currentLeft + rect.width > vw - pad) {
            currentLeft = Math.max(pad, vw - rect.width - pad);
        }
        if (currentTop + rect.height > vh - pad) {
            currentTop = Math.max(pad, vh - rect.height - pad);
        }
        menu.style.left = `${currentLeft}px`;
        menu.style.top = `${currentTop}px`;
    };

    const renderList = (focusFolderPath = null, resetScroll = false) => {
        hidePreview();
        const prevScrollTop = resetScroll ? 0 : listWrap.scrollTop;
        const query = filterInput.value.trim().toLowerCase();
        const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
        const isSearching = tokens.length > 0;
        const tree = filterTreeNode(fullTree, tokens);

        listWrap.innerHTML = "";
        if (!tree || (tree.folders.size === 0 && tree.files.length === 0)) {
            const empty = document.createElement("div");
            empty.textContent =
                wildcardsList.length === 0 ? "(와일드카드 없음)" : "(검색 결과 없음)";
            Object.assign(empty.style, {
                padding: "8px 10px",
                color: "#71717a",
                fontSize: "12px",
            });
            listWrap.appendChild(empty);
            repositionMenu();
            return;
        }

        const frag = document.createDocumentFragment();
        let rowCount = 0;
        let truncated = false;
        let focusedFolderRow = null;

        const appendNode = (node, depth) => {
            if (truncated) return;

            const sortedFiles = [...node.files].sort((a, b) => naturalCmp(a.name, b.name));
            const sortedFolders = [...node.folders.values()].sort((a, b) =>
                naturalCmp(a.name, b.name)
            );

            for (const file of sortedFiles) {
                if (rowCount >= MAX_RENDER_ROWS) {
                    truncated = true;
                    return;
                }
                rowCount++;

                const row = document.createElement("div");
                Object.assign(row.style, {
                    padding: `4px 10px 4px ${12 + depth * 14}px`,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    color: "#e4e4e7",
                });
                row.textContent = file.name;
                row.title = file.tag;

                row.addEventListener("mouseenter", () => {
                    row.style.background = "#d4d4d8";
                    row.style.color = "#111113";
                    showPreviewForItem(file.tag, menu, row);
                });
                row.addEventListener("mouseleave", () => {
                    row.style.background = "";
                    row.style.color = "#e4e4e7";
                });
                row.addEventListener("click", (e) => {
                    e.stopPropagation();
                    onSelect(file.tag);
                    closeTreeMenu();
                });
                frag.appendChild(row);
            }

            for (const folder of sortedFolders) {
                if (rowCount >= MAX_RENDER_ROWS) {
                    truncated = true;
                    return;
                }
                rowCount++;

                const isOpen = isSearching || expandedPaths.has(folder.path);
                const row = document.createElement("div");
                Object.assign(row.style, {
                    padding: `4px 10px 4px ${8 + depth * 14}px`,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    color: "#a1a1aa",
                });

                if (folder.path === focusFolderPath) {
                    focusedFolderRow = row;
                }

                const arrow = document.createElement("span");
                arrow.textContent = isOpen ? "▼" : "▶";
                Object.assign(arrow.style, {
                    fontSize: "10px",
                    width: "12px",
                    flex: "0 0 12px",
                    textAlign: "center",
                    color: "#8b8b93",
                });

                const label = document.createElement("span");
                label.textContent = folder.name;
                Object.assign(label.style, {
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                });

                row.appendChild(arrow);
                row.appendChild(label);

                row.addEventListener("mouseenter", () => {
                    hidePreview();
                    row.style.background = "#2e2e34";
                    row.style.color = "#f4f4f5";
                });
                row.addEventListener("mouseleave", () => {
                    row.style.background = "";
                    row.style.color = "#a1a1aa";
                });
                row.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (isSearching) return;
                    if (expandedPaths.has(folder.path)) {
                        expandedPaths.delete(folder.path);
                        renderList(null, false);
                    } else {
                        expandedPaths.add(folder.path);
                        renderList(folder.path, false);
                    }
                });
                frag.appendChild(row);

                if (isOpen) {
                    appendNode(folder, depth + 1);
                }
            }
        };

        appendNode(tree, 0);

        if (truncated) {
            const note = document.createElement("div");
            note.textContent = `상위 ${MAX_RENDER_ROWS}개만 표시됨 (검색어를 더 입력하세요)`;
            Object.assign(note.style, {
                padding: "6px 10px",
                color: "#71717a",
                fontSize: "11px",
                borderTop: "1px solid #2e2e33",
            });
            frag.appendChild(note);
        }

        listWrap.appendChild(frag);
        repositionMenu();
        listWrap.scrollTop = prevScrollTop;

        if (focusedFolderRow) {
            const listRect = listWrap.getBoundingClientRect();
            const fRect = focusedFolderRow.getBoundingClientRect();
            const neededBottom = fRect.bottom + 140;
            if (neededBottom > listRect.bottom) {
                const maxDelta = Math.max(0, fRect.top - listRect.top);
                const delta = Math.min(neededBottom - listRect.bottom, maxDelta);
                if (delta > 0) {
                    listWrap.scrollTop += delta;
                }
            }
        }
    };

    filterInput.addEventListener("input", () => renderList(null, true));
    filterInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
            closeTreeMenu();
        }
    });

    document.body.appendChild(menu);
    activeMenuEl = menu;
    activeMenuWidget = widget;

    renderList(null, true);
    requestAnimationFrame(() => filterInput.focus());

    const onOutsidePointerDown = (e) => {
        if (!menu.contains(e.target)) {
            closeTreeMenu();
        }
    };
    const onGlobalKeyDown = (e) => {
        if (e.key === "Escape") {
            closeTreeMenu();
        }
    };
    const onBlur = () => closeTreeMenu();

    setTimeout(() => {
        if (activeMenuEl !== menu) return;
        document.addEventListener("pointerdown", onOutsidePointerDown, true);
        document.addEventListener("keydown", onGlobalKeyDown, true);
        window.addEventListener("blur", onBlur);
        window.addEventListener("resize", repositionMenu);
        activeOutsideCleanup = () => {
            document.removeEventListener("pointerdown", onOutsidePointerDown, true);
            document.removeEventListener("keydown", onGlobalKeyDown, true);
            window.removeEventListener("blur", onBlur);
            window.removeEventListener("resize", repositionMenu);
        };
    }, 0);
}

// ---------------------------------------------------------------------------
// 위젯, 입력 소켓(node.inputs), 출력 소켓(node.outputs) 동기화 유틸
// ---------------------------------------------------------------------------
function setWidgetVisible(widget, visible) {
    if (!widget) return;
    if (!Object.prototype.hasOwnProperty.call(widget, "_origType")) {
        widget._origType = widget.type;
        widget._origComputeSize = widget.computeSize;
        widget._origDraw = widget.draw;
    }

    if (visible) {
        widget.type = widget._origType;
        widget.computeSize = widget._origComputeSize;
        if (widget._origDraw !== undefined) {
            widget.draw = widget._origDraw;
        } else {
            delete widget.draw;
        }
        widget.hidden = false;
    } else {
        widget.type = "hidden";
        widget.computeSize = () => [0, -4];
        widget.draw = () => {};
        widget.hidden = true;
        widget.last_y = undefined;
    }

    if (widget.inputEl) {
        widget.inputEl.style.display = visible ? "" : "none";
        const domWrapper = widget.inputEl.closest?.(".dom-widget");
        if (domWrapper) {
            domWrapper.style.display = visible ? "" : "none";
        }
    }
    if (widget.element) {
        widget.element.style.display = visible ? "" : "none";
    }
}

function slotWidgetNames(slotIndex) {
    return [
        `text_${slotIndex}`,
        `populated_${slotIndex}`,
        `mode_${slotIndex}`,
        `select_wildcard_${slotIndex}`,
    ];
}

function syncHiddenInputSockets(node, activeCount) {
    if (!Array.isArray(node.inputs)) return;
    if (!node._stashedInputs) {
        node._stashedInputs = new Map();
    }

    const inactiveNames = new Set();
    for (let i = activeCount + 1; i <= MAX_SLOTS; i++) {
        for (const name of slotWidgetNames(i)) {
            inactiveNames.add(name);
        }
    }

    for (let idx = node.inputs.length - 1; idx >= 0; idx--) {
        const inp = node.inputs[idx];
        const key = inp?.widget?.name || inp?.name;
        if (key && inactiveNames.has(key) && inp.link == null) {
            node._stashedInputs.set(key, inp);
            node.inputs.splice(idx, 1);
        }
    }

    for (let i = 1; i <= activeCount; i++) {
        for (const name of slotWidgetNames(i)) {
            const stashed = node._stashedInputs.get(name);
            if (!stashed) continue;
            const exists = node.inputs.some(
                (inp) => (inp?.widget?.name || inp?.name) === name
            );
            if (!exists) {
                node.inputs.push(stashed);
            }
            node._stashedInputs.delete(name);
        }
    }
}

function syncOutputSockets(node, activeCount, outputMode = "separate") {
    const combined = outputMode === "combined";
    const outputCount = combined ? 1 : activeCount;
    if (!Array.isArray(node.outputs)) {
        node.outputs = [];
    }

    while (node.outputs.length < outputCount) {
        const idx = node.outputs.length + 1;
        node.addOutput(`processed_text ${idx}`, "STRING");
    }

    while (node.outputs.length > outputCount) {
        node.removeOutput(node.outputs.length - 1);
    }

    for (let i = 0; i < outputCount; i++) {
        const expectedName = combined ? "processed_text" : `processed_text ${i + 1}`;
        const out = node.outputs[i];
        if (out) {
            out.name = expectedName;
            out.type = "STRING";
            if (out.localized_name && out.localized_name !== expectedName) {
                delete out.localized_name;
            }
        }
    }
}

// The UI declares output_mode first, but keep existing slot widget positions
// in workflow JSON so older metadata readers can still locate populated_i.
function saveOutputModeLast(data) {
    const values = data?.widgets_values;
    if (Array.isArray(values) && OUTPUT_MODES.includes(values[0])) {
        data.widgets_values = [...values.slice(1), values[0]];
    }
    return data;
}

function restoreOutputModeFirst(data) {
    if (!data || typeof data !== "object") return data;
    const values = data.widgets_values;
    const named = data.widgets_values_named;
    const namedMode = named?.output_mode;
    let mode = OUTPUT_MODES.includes(namedMode) ? namedMode : "separate";
    let restored = values;
    if (Array.isArray(values)) {
        if (OUTPUT_MODES.includes(values[0])) {
            mode = OUTPUT_MODES.includes(namedMode) ? namedMode : values[0];
            restored = [mode, ...values.slice(1)];
        } else if (values.length === LEGACY_WIDGET_COUNT + 1 && OUTPUT_MODES.includes(values.at(-1))) {
            mode = OUTPUT_MODES.includes(namedMode) ? namedMode : values.at(-1);
            restored = [mode, ...values.slice(0, -1)];
        } else {
            // Old workflows did not have output_mode at all.
            restored = [mode, ...values];
        }
    }
    return {
        ...data,
        ...(Array.isArray(restored) ? { widgets_values: restored } : {}),
        ...(named && typeof named === "object" ? { widgets_values_named: { ...named, output_mode: mode } } : {}),
    };
}

function installOutputModePersistence(node) {
    // Legacy LiteGraph uses serialize(); current frontend can also serialize
    // directly from store state. Both wrappers are idempotent.
    for (const method of ["serialize", "serializeFromStoreState"]) {
        const original = node[method];
        if (typeof original !== "function") continue;
        node[method] = function (...args) {
            return saveOutputModeLast(original.apply(this, args));
        };
    }
    const configure = node.configure;
    if (typeof configure === "function") {
        node.configure = function (data, ...args) {
            return configure.call(this, restoreOutputModeFirst(data), ...args);
        };
    }
}

function getAnchorScreenPos(eventOrOptions, node, widget) {
    const ev = eventOrOptions?.e ?? eventOrOptions;
    if (typeof ev?.clientX === "number" && typeof ev?.clientY === "number") {
        return { x: ev.clientX, y: ev.clientY };
    }
    const canvasEl = app.canvas?.canvas;
    const ds = app.canvas?.ds;
    if (canvasEl && ds && node && typeof widget?.last_y === "number") {
        const rect = canvasEl.getBoundingClientRect();
        const x = rect.left + (node.pos[0] + ds.offset[0] + 15) * ds.scale;
        const y = rect.top + (node.pos[1] + widget.last_y + 20 + ds.offset[1]) * ds.scale;
        return { x, y };
    }
    return { x: 200, y: 200 };
}

function configureWildcardTreeWidget(selectWidget, slotIndex, textWidget, node) {
    const usesClassClick = typeof selectWidget.onClick === "function";

    selectWidget.type = "wildcard_tree";
    selectWidget.label = "Select to add Wildcard";
    selectWidget.computeSize = (width) => [
        width,
        typeof LiteGraph !== "undefined" ? LiteGraph.NODE_WIDGET_HEIGHT : 20,
    ];

    // 사이드바(WidgetLegacy)가 widget.width를 패널 너비로 덮어쓰는 ComfyUI 프런트엔드 버그 방어
    try {
        Object.defineProperty(selectWidget, "width", {
            configurable: true,
            get() {
                return undefined;
            },
            set() {},
        });
    } catch {
        // ignore
    }

    selectWidget.draw = function (ctx, n, widgetWidth, y, H) {
        const isMainCanvas = app.canvas?.canvas && ctx?.canvas === app.canvas.canvas;
        const effectiveWidth =
            isMainCanvas && n?.size?.[0] ? n.size[0] : widgetWidth;

        const margin = 15;
        const radius = H * 0.5;
        const pillWidth = Math.max(0, effectiveWidth - margin * 2);

        ctx.save();
        ctx.fillStyle =
            (typeof LiteGraph !== "undefined" && LiteGraph.WIDGET_BGCOLOR) || "#222";
        ctx.strokeStyle =
            (typeof LiteGraph !== "undefined" && LiteGraph.WIDGET_OUTLINE_COLOR) || "#666";
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
            ctx.roundRect(margin, y, pillWidth, H, radius);
        } else {
            ctx.rect(margin, y, pillWidth, H);
        }
        ctx.fill();
        ctx.stroke();

        ctx.font = "12px Arial";
        ctx.textBaseline = "middle";
        const cy = y + H * 0.5;

        const rightText = "▼";
        const rightWidth = ctx.measureText(rightText).width;
        const leftMaxWidth = pillWidth - rightWidth - 28;

        if (leftMaxWidth > 20) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(margin + 10, y, leftMaxWidth, H);
            ctx.clip();
            ctx.fillStyle =
                (typeof LiteGraph !== "undefined" &&
                    LiteGraph.WIDGET_SECONDARY_TEXT_COLOR) ||
                "#999";
            ctx.textAlign = "left";
            ctx.fillText("Select to add Wildcard", margin + 12, cy);
            ctx.restore();
        }

        ctx.fillStyle =
            (typeof LiteGraph !== "undefined" && LiteGraph.WIDGET_TEXT_COLOR) || "#DDD";
        ctx.textAlign = "right";
        ctx.fillText(rightText, effectiveWidth - margin - 12, cy);
        ctx.restore();
    };

    const triggerTreeMenu = (eventOrOptions) => {
        if (selectWidget.hidden) return false;
        const { x, y } = getAnchorScreenPos(eventOrOptions, node, selectWidget);
        openWildcardTreeMenu(x, y, selectWidget, async (pickedTag) => {
            if (textWidget) {
                const cur = textWidget.value || "";
                const sep =
                    cur.trim() !== "" && !cur.trimEnd().endsWith(",") ? ", " : "";
                const next = `${cur}${sep}${pickedTag}`;
                textWidget.value = next;
                if (textWidget.inputEl && textWidget.inputEl.value !== next) {
                    textWidget.inputEl.value = next;
                }
            }
            app.graph?.setDirtyCanvas(true, true);
        });
        return true;
    };

    selectWidget.onClick = function (options) {
        return triggerTreeMenu(options);
    };

    if (!usesClassClick) {
        selectWidget.mouse = function (event) {
            if (event?.type !== "pointerdown" && event?.type !== "mousedown") {
                return false;
            }
            return triggerTreeMenu(event);
        };
    }

    Object.defineProperty(selectWidget, "value", {
        configurable: true,
        set() {},
        get() {
            return PLACEHOLDER_LABEL;
        },
    });
    selectWidget.serializeValue = () => PLACEHOLDER_LABEL;
}

app.registerExtension({
    name: "Impact.MultiWildcardSlotProcessor",

    nodeCreated(node) {
        if (node.comfyClass !== "MultiWildcardSlotProcessor") return;

        const findWidget = (name) => node.widgets?.find((w) => w.name === name);
        const outputModeWidget = findWidget("output_mode");
        installOutputModePersistence(node);
        const modeUpdateWidget = findWidget("mode_update");
        const slotCountWidget = findWidget("slot_count");
        let isConfigured = false;

        const getActiveCount = () =>
            Math.max(1, Math.min(MAX_SLOTS, Number(slotCountWidget?.value ?? 3)));

        const applyUpdateModeToActiveSlots = (modeVal) => {
            if (!["populate", "fixed", "reproduce"].includes(modeVal)) return;
            const count = getActiveCount();
            for (let i = 1; i <= count; i++) {
                const modeW = findWidget(`mode_${i}`);
                if (modeW) {
                    modeW.value = modeVal;
                }
            }
            node.setDirtyCanvas?.(true, true);
            app.graph?.setDirtyCanvas(true, true);
        };

        const updateSlotVisibility = (resizeNode = true) => {
            const count = getActiveCount();
            const prevWidth = node.size?.[0] ?? 0;
            const prevHeight = node.size?.[1] ?? 0;

            for (let i = 1; i <= MAX_SLOTS; i++) {
                const visible = i <= count;
                for (const name of slotWidgetNames(i)) {
                    setWidgetVisible(findWidget(name), visible);
                }
            }
            syncHiddenInputSockets(node, count);
            syncOutputSockets(node, count, outputModeWidget?.value);

            const computed = node.computeSize();
            if (resizeNode) {
                node.setSize([Math.max(prevWidth, computed[0]), computed[1]]);
            } else {
                node.setSize([Math.max(prevWidth, computed[0]), Math.max(prevHeight, computed[1])]);
            }
            node.setDirtyCanvas?.(true, true);
            app.graph?.setDirtyCanvas(true, true);
        };

        for (let i = 1; i <= MAX_SLOTS; i++) {
            const textWidget = findWidget(`text_${i}`);
            const popWidget = findWidget(`populated_${i}`);
            const modeWidget = findWidget(`mode_${i}`);
            const selectWidget = findWidget(`select_wildcard_${i}`);

            if (textWidget?.inputEl) {
                textWidget.inputEl.placeholder = `Wildcard Prompt ${i} (User input)`;
            }
            if (popWidget?.inputEl) {
                popWidget.inputEl.placeholder = `Populated Prompt ${i} (Will be generated automatically)`;
                popWidget.inputEl.disabled = true;
            }

            if (modeWidget) {
                modeWidget.label = "mode";
                const initialMode = modeWidget.value || "populate";
                modeWidget._modeValue = initialMode;
                Object.defineProperty(modeWidget, "value", {
                    configurable: true,
                    set(val) {
                        if (val === true) modeWidget._modeValue = "populate";
                        else if (val === false) modeWidget._modeValue = "fixed";
                        else modeWidget._modeValue = val || "populate";

                        if (popWidget?.inputEl) {
                            popWidget.inputEl.disabled =
                                modeWidget._modeValue === "populate";
                        }
                    },
                    get() {
                        return modeWidget._modeValue ?? "populate";
                    },
                });
                modeWidget.value = initialMode;
            }

            if (selectWidget) {
                configureWildcardTreeWidget(selectWidget, i, textWidget, node);
            }
        }

        if (modeUpdateWidget) {
            const origUpdateCb = modeUpdateWidget.callback;
            modeUpdateWidget.callback = function (value, ...rest) {
                origUpdateCb?.apply(this, [value, ...rest]);
                applyUpdateModeToActiveSlots(value);
            };
        }

        if (outputModeWidget) {
            const origCb = outputModeWidget.callback;
            outputModeWidget.callback = function (...args) {
                origCb?.apply(this, args);
                updateSlotVisibility(true);
            };
        }

        if (slotCountWidget) {
            const origCb = slotCountWidget.callback;
            slotCountWidget.callback = function (...args) {
                origCb?.apply(this, args);
                updateSlotVisibility(true);
            };
        }

        const origConfigure = node.onConfigure;
        node.onConfigure = function (...args) {
            isConfigured = true;
            const res = origConfigure?.apply(this, args);
            updateSlotVisibility(false);
            requestAnimationFrame(() => updateSlotVisibility(false));
            return res;
        };

        updateSlotVisibility(true);
        requestAnimationFrame(() => {
            if (!isConfigured) {
                updateSlotVisibility(true);
            }
        });
    },
});