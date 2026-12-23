// ==UserScript==
// @name         NTR ToolBox
// @namespace    http://tampermonkey.net/
// @version      1.1.2
// @author       TheNano
// @description  ToolBox for Novel Translate bot website
// @license      MIT
// @icon         https://github.com/LittleSurvival/NTR-ToolBox/blob/main/icon.jpg?raw=true
// @downloadURL  https://update.greasyfork.org/scripts/527754/NTR%20ToolBox.user.js
// @updateURL    https://update.greasyfork.org/scripts/527754/NTR%20ToolBox.meta.js
// @match        https://books.fishhawk.top/*
// @match        https://books1.fishhawk.top/*
// @match        https://n.novelia.cc/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
MIT License

Copyright (c) 2026 TheNano

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/


(function() {
	"use strict";
	var s = new Set();
	var _css = async (t) => {
		if (s.has(t)) return;
		s.add(t);
		((css) => {
			const style = document.createElement("style");
			style.textContent = css;
			document.head.append(style);
		})(t);
	};
	function isRecord(value) {
		return typeof value === "object" && value !== null && !Array.isArray(value);
	}
	function parseRecord(raw) {
		if (!raw) return null;
		try {
			const parsed = JSON.parse(raw);
			return isRecord(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}
	var AuthService = class {
		storage;
		constructor(storage) {
			this.storage = storage;
		}
		getToken() {
			const auth = parseRecord(this.storage.getItem("web-kit:session:v1"));
			return typeof auth?.token === "string" && auth.token.trim().length > 0 ? auth.token : null;
		}
	};
	var HttpError = class extends Error {
		status;
		constructor(status) {
			super(status === 401 || status === 403 ? `登入失效或無權限（HTTP ${status}）` : `請求失敗（HTTP ${status}）`);
			this.status = status;
			this.name = "HttpError";
		}
	};
	function delay(ms, signal) {
		signal.throwIfAborted();
		return new Promise((resolve, reject) => {
			const onAbort = () => {
				clearTimeout(timer);
				reject(signal.reason);
			};
			const timer = setTimeout(() => {
				signal.removeEventListener("abort", onAbort);
				resolve();
			}, ms);
			signal.addEventListener("abort", onAbort, { once: true });
		});
	}
	function errorMessage(error) {
		return (error instanceof Error ? error.message : "操作失敗").replace(/Bearer\s+[^\s]+/gi, "Bearer [hidden]").replace(/sk-[\w-]+/g, "[hidden]");
	}
	var ApiService = class {
		auth;
		constructor(auth) {
			this.auth = auth;
		}
		async getJson(url, signal) {
			const target = new URL(url, location.origin);
			if (target.origin !== location.origin) throw new Error("站點 API 請求必須與目前頁面同源");
			for (let attempt = 0; attempt < 3; attempt++) {
				signal.throwIfAborted();
				try {
					const token = this.auth.getToken();
					const response = await fetch(target, {
						signal: AbortSignal.any([signal, AbortSignal.timeout(15e3)]),
						headers: token ? { Authorization: `Bearer ${token}` } : {}
					});
					if (!response.ok) throw new HttpError(response.status);
					return await response.json();
				} catch (error) {
					signal.throwIfAborted();
					if (error instanceof HttpError && error.status < 500 && error.status !== 429) throw error;
					if (attempt === 2) throw error;
					await delay(1e3 * 2 ** attempt, signal);
				}
			}
			throw new Error("API 重試已達上限");
		}
	};
	function webTask(url, start, end, mode, useBrowserCrawler = false) {
		return `web${url}?level=${mode}&forceMetadata=false&useBrowserCrawler=${useBrowserCrawler}&startIndex=${start}&endIndex=${end}`;
	}
	function wenkuTask(series, volume, mode, useBrowserCrawler = false) {
		return `wenku/${series}/${encodeURIComponent(volume)}?level=${mode}&forceMetadata=false&useBrowserCrawler=${useBrowserCrawler}&startIndex=0&endIndex=65535`;
	}
	function taskIdentity(task) {
		const separator = task.indexOf("?");
		const descriptor = separator < 0 ? task : task.slice(0, separator);
		const query = new URLSearchParams(separator < 0 ? "" : task.slice(separator + 1));
		if (!/^(web|wenku|local|personal|personal2)\//.test(descriptor)) return task;
		for (const [name, value] of [
			["forceMetadata", "false"],
			["useBrowserCrawler", "false"],
			["startIndex", "0"],
			["endIndex", "65535"]
		]) if (name && value && !query.has(name)) query.set(name, value);
		if (descriptor.startsWith("wenku/") && query.get("startIndex") === "0" && query.get("endIndex") === "65536") query.set("endIndex", "65535");
		query.sort();
		return `${descriptor}?${query}`;
	}
	var WorkspaceService = class {
		storage;
		constructor(storage) {
			this.storage = storage;
		}
		read(kind) {
			const raw = this.storage.getItem(this.key(kind));
			const defaults = {
				workers: kind === "sakura" ? [
					{
						id: "共享",
						endpoint: "https://sakura-share.one"
					},
					{
						id: "本机",
						endpoint: "http://127.0.0.1:8080"
					},
					{
						id: "AutoDL",
						endpoint: "http://127.0.0.1:6006"
					}
				] : [],
				jobs: [],
				uncompletedJobs: []
			};
			if (!raw) return defaults;
			const stored = JSON.parse(raw);
			if (!isRecord(stored)) throw new Error("工作區資料格式不相容，已停止修改");
			const data = {
				...defaults,
				...stored
			};
			if (!isRecord(data) || !Array.isArray(data.workers) || !Array.isArray(data.jobs) || !Array.isArray(data.uncompletedJobs) || !data.workers.every((worker) => isRecord(worker) && typeof worker.id === "string") || !data.jobs.every((job) => isRecord(job) && typeof job.task === "string") || !data.uncompletedJobs.every((job) => isRecord(job) && typeof job.task === "string")) throw new Error("工作區資料格式不相容，已停止修改");
			return data;
		}
		async addJobs(kind, jobs, signal) {
			const route = location.href;
			return this.mutate(kind, signal, (data) => {
				if (location.href !== route) throw new Error("頁面已切換");
				const positions = new Map(data.jobs.map((job, index) => [taskIdentity(job.task), index]));
				const added = [];
				for (const job of jobs) {
					const entry = {
						...job,
						createAt: Date.now()
					};
					const key = taskIdentity(job.task);
					const index = positions.get(key);
					if (index === void 0) {
						positions.set(key, data.jobs.length);
						data.jobs.push(entry);
					} else if (data.jobs[index]?.finishAt !== void 0) data.jobs[index] = entry;
					else continue;
					added.push(entry);
				}
				return added;
			});
		}
		key(kind) {
			return `workspace-${kind}`;
		}
		async mutate(kind, signal, change) {
			signal.throwIfAborted();
			if (!navigator.locks) throw new Error("瀏覽器不支援 Web Locks，已停止工作區修改以避免分頁互相覆蓋");
			const key = this.key(kind);
			return navigator.locks.request(`NTRToolBox:${key}`, { signal }, () => {
				signal.throwIfAborted();
				const oldValue = this.storage.getItem(key);
				const data = this.read(kind);
				const result = change(data);
				const newValue = JSON.stringify(data);
				if (oldValue === newValue) return result;
				this.storage.setItem(key, newValue);
				window.dispatchEvent(new StorageEvent("storage", {
					key,
					oldValue,
					newValue,
					url: location.href,
					storageArea: this.storage
				}));
				return result;
			});
		}
	};
	function listQuery(search, page, limit) {
		const route = new URLSearchParams(search);
		const selected = route.getAll("selected");
		const mask = selectedNumber(selected[0], 255);
		const providers = [
			"kakuyomu",
			"syosetu",
			"novelup",
			"hameln",
			"pixiv",
			"alphapolis"
		].filter((_, index) => (mask & 1 << index) !== 0);
		return new URLSearchParams({
			page: String(page),
			pageSize: String(limit),
			query: route.get("query") ?? "",
			provider: providers.join(","),
			type: String(selectedNumber(selected[1], 0)),
			level: String(selectedNumber(selected[2], 0)),
			translate: String(selectedNumber(selected[3], 0)),
			sort: String(selectedNumber(selected[4], 0))
		});
	}
	function favoriteSort(search, createTimeFirst, offset = 4) {
		return selectedNumber(new URLSearchParams(search).getAll("selected")[offset], 0) === 0 ? createTimeFirst ? "create" : "update" : createTimeFirst ? "update" : "create";
	}
	function selectedNumber(value, fallback) {
		const parsed = value === void 0 || value === "" ? NaN : Number(value);
		return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
	}
	function allowedHost(hostname) {
		return [
			"books.fishhawk.top",
			"books1.fishhawk.top",
			"n.novelia.cc"
		].includes(hostname);
	}
	function pageKind(pathname) {
		const path = pathname.replace(/\/+$/, "") || "/";
		if (path === "/wenku") return "wenkus";
		if (/^\/wenku\/[^/]+$/.test(path)) return "wenku";
		if (path === "/novel") return "novels";
		if (path.startsWith("/novel/")) return "novel";
		if (/^\/favorite\/web(?:\/[^/]+)?$/.test(path)) return "favorite-web";
		if (/^\/favorite\/wenku(?:\/[^/]+)?$/.test(path)) return "favorite-wenku";
		if (workspaceKind(path)) return "workspace";
		return "other";
	}
	function workspaceKind(pathname) {
		const match = /^\/workspace\/(sakura|gpt)(?:-pipeline)?\/?$/.exec(pathname);
		return match?.[1] === "sakura" ? "sakura" : match?.[1] === "gpt" ? "gpt" : null;
	}
	function favoriteId(url) {
		const path = url.pathname.replace(/\/+$/, "");
		return /^\/favorite\/(web|wenku)$/.test(path) ? "default" : decodeURIComponent(path.split("/").pop() ?? "default");
	}
	var listLabels = {
		novels: "网络小说列表",
		wenkus: "文库小说列表",
		"favorite-web": "网络小说收藏列表",
		"favorite-wenku": "文库小说收藏列表"
	};
	var SiteAdapter = class {
		listRegion() {
			const page = pageKind(location.pathname);
			if (!(page in listLabels)) return null;
			return document.querySelector(`[role="region"][aria-label="${listLabels[page]}"]`);
		}
		workspaceTitle(heading) {
			return [...document.querySelectorAll("main h2")].find((node) => node.textContent?.trim() === heading);
		}
		workspaceAction(heading, action) {
			return this.workspaceTitle(heading)?.parentElement?.querySelector(`button[aria-label="${action}"]`) ?? null;
		}
		toolboxAnchor() {
			const page = pageKind(location.pathname);
			if (page === "workspace") return this.workspaceAction("翻译器", "添加");
			if (page === "wenku") return [...document.querySelectorAll("main section button")].find((button) => /^(术语表|術語表)/.test(button.textContent?.trim() ?? ""))?.closest("section") ?? null;
			return this.listRegion()?.querySelector("nav[aria-label=\"分页\"], [data-orientation=\"horizontal\"].mx-0, [role=\"separator\"].mx-0") ?? null;
		}
		visibleBooks() {
			const wenku = pageKind(location.pathname) === "wenkus";
			const links = this.listRegion()?.querySelectorAll(wenku ? ".grid a[href^=\"/wenku/\"]" : ".divide-y a[href^=\"/novel/\"]");
			const books = new Map();
			for (const link of links ?? []) {
				const path = new URL(link.href).pathname;
				if (wenku ? !/^\/wenku\/[^/]+$/.test(path) : !/^\/novel\/[^/]+\/[^/]+$/.test(path)) continue;
				const id = path.slice(wenku ? 7 : 6);
				books.set(id, link.textContent?.trim() || id);
			}
			return books;
		}
		taskCounts() {
			const cards = document.querySelectorAll("main .task-card");
			const counts = {
				done: 0,
				active: 0,
				failed: 0,
				total: cards.length
			};
			for (const card of cards) {
				const progress = card.querySelector("[role=\"progressbar\"]")?.getAttribute("aria-valuetext") ?? "";
				if (/处理中\s*[1-9]\d*\s*章/.test(progress) || card.querySelector(".task-progress-shimmer") || card.querySelector(".text-info")?.textContent?.trim() === "处理中") counts.active++;
				else if (/失败\s*[1-9]\d*\s*章/.test(progress) || card.querySelector("[aria-label=\"重试失败\"]")) counts.failed++;
				else if (card.querySelector(".text-success")?.textContent?.trim() === "已完成") counts.done++;
			}
			return counts;
		}
		favoriteWebQuery(search, page, limit) {
			const params = listQuery(search, page, limit);
			params.set("sort", favoriteSort(search, this.favoriteCreateTimeFirst()));
			return params;
		}
		favoriteWenkuQuery(search, page, limit) {
			return new URLSearchParams({
				page: String(page),
				pageSize: String(limit),
				sort: favoriteSort(search, this.favoriteCreateTimeFirst(), 0)
			});
		}
		favoriteCreateTimeFirst() {
			return parseRecord(localStorage.getItem("setting"))?.favoriteCreateTimeFirst === true;
		}
	};
	function apiPage(value) {
		if (!isRecord(value) || !Array.isArray(value.items)) throw new Error("小說列表回應格式不相容");
		const pageNumber = value.pageNumber;
		if (pageNumber !== void 0 && (typeof pageNumber !== "number" || !Number.isSafeInteger(pageNumber) || pageNumber < 0)) throw new Error("小說列表回應頁數不正確");
		return {
			items: value.items,
			pageNumber
		};
	}
	function volumeIds(value) {
		if (!isRecord(value) || !Array.isArray(value.volumeJp)) throw new Error("文庫回應缺少 volumeJp");
		return [...new Set(value.volumeJp.map((volume) => {
			if (!isRecord(volume) || typeof volume.volumeId !== "string") throw new Error("文庫回應缺少 volumeId");
			return volume.volumeId;
		}))];
	}
	function favoredWenkuIds(items) {
		return [...new Set(items.map((item) => {
			if (!isRecord(item) || typeof item.id !== "string") throw new Error("收藏文庫回應缺少 id");
			return item.id;
		}))];
	}
	function jobBookCount(jobs) {
		return new Set(jobs.map((job) => job.task.startsWith("wenku/") ? job.task.split("/")[1] : job.task.split("?")[0])).size;
	}
	var QueueService = class {
		api;
		workspace;
		site;
		constructor(api, workspace, site) {
			this.api = api;
			this.workspace = workspace;
			this.site = site;
		}
		async queue(kind, mode, signal, useBrowserCrawler = false) {
			signal.throwIfAborted();
			const route = new URL(location.href);
			const page = pageKind(route.pathname);
			const failures = [];
			const jobs = [];
			let books;
			switch (page) {
				case "wenku": {
					const id = route.pathname.split("/")[2];
					books = new Map([[id, id]]);
					break;
				}
				case "wenkus":
				case "novels":
					books = this.site.visibleBooks();
					if (!books.size) throw new Error("本頁沒有可排隊的小說");
					break;
				case "favorite-web":
				case "favorite-wenku":
					books = await this.favorites(route, page === "favorite-web", signal);
					break;
				default: throw new Error("目前頁面不支援批次排隊");
			}
			const web = page === "novels" || page === "favorite-web";
			for (const [id, title] of books) {
				signal.throwIfAborted();
				if (web) {
					jobs.push({
						task: webTask(id, 0, 65535, mode, useBrowserCrawler),
						description: title
					});
					continue;
				}
				try {
					const detail = await this.api.getJson(`/api/wenku/${encodeURIComponent(id)}`, signal);
					for (const volume of volumeIds(detail)) jobs.push({
						task: wenkuTask(id, volume, mode),
						description: volume
					});
				} catch (error) {
					signal.throwIfAborted();
					if (error instanceof HttpError && [401, 403].includes(error.status)) throw error;
					failures.push(`${id}：${errorMessage(error)}`);
				}
			}
			signal.throwIfAborted();
			if (location.href !== route.href) throw new Error("頁面已切換");
			const added = jobs.length ? await this.workspace.addJobs(kind, jobs, signal) : [];
			const skipped = jobs.length - added.length;
			const count = jobBookCount(added);
			const details = failures.length ? `；${failures.length} 本文庫讀取失敗：${failures.slice(0, 3).join("；")}` : "";
			return {
				status: failures.length ? jobs.length ? "partial" : "failed" : "success",
				message: `新增 ${added.length} 個任務／${count} 本小說，跳過 ${skipped} 個已排任務${details}`,
				books: count,
				added: added.length,
				skipped
			};
		}
		async favorites(route, web, signal) {
			const id = encodeURIComponent(favoriteId(route));
			const size = web ? 30 : 24;
			const books = new Map();
			for (let page = 0;; page++) {
				const params = web ? this.site.favoriteWebQuery(route.search, page, size) : this.site.favoriteWenkuQuery(route.search, page, size);
				const data = apiPage(await this.api.getJson(`/api/user/favored-${web ? "web" : "wenku"}/${id}?${params}`, signal));
				const before = books.size;
				if (web) for (const item of data.items) {
					if (!isRecord(item) || typeof item.providerId !== "string" || typeof item.novelId !== "string") throw new Error("收藏小說回應缺少識別碼");
					books.set(`/${item.providerId}/${item.novelId}`, String(item.titleZh || item.titleJp || item.novelId));
				}
				else for (const book of favoredWenkuIds(data.items)) books.set(book, book);
				if (data.pageNumber !== void 0 ? page + 1 >= data.pageNumber : data.items.length < size) return books;
				if (data.pageNumber === void 0 && before === books.size) throw new Error("收藏 API 重複回傳同一頁，已停止擷取");
			}
		}
	};
	var modeKey = "ntr-toolbox:mode";
	var crawlerKey = "ntr-toolbox:browser-crawler";
	var modes = {
		normal: "常規",
		expire: "過期",
		all: "重翻"
	};
	var scopes = {
		novels: "本頁小說",
		wenkus: "本頁文庫・全卷",
		wenku: "本文庫・全卷",
		"favorite-web": "",
		"favorite-wenku": "此收藏夾・全部符合篩選的文庫全卷"
	};
	function button(label, click) {
		const element = document.createElement("button");
		element.type = "button";
		element.textContent = label;
		element.addEventListener("click", click);
		return element;
	}
	var ToolboxApp = class {
		site;
		queue;
		host;
		summary;
		translating = false;
		route = "";
		controller = new AbortController();
		timer;
		observer = new MutationObserver(() => this.sync(false));
		attempts = 0;
		nextRetry = 0;
		constructor(site, queue) {
			this.site = site;
			this.queue = queue;
		}
		start() {
			this.sync();
			this.observer.observe(document.body, {
				childList: true,
				subtree: true
			});
			document.addEventListener("click", this.onStop, true);
			this.timer = setInterval(() => {
				this.sync();
				this.retry();
			}, 500);
		}
		dispose() {
			clearInterval(this.timer);
			this.observer.disconnect();
			document.removeEventListener("click", this.onStop, true);
			this.controller.abort();
			this.host?.remove();
			this.summary?.remove();
		}
		onStop = (event) => {
			const kind = workspaceKind(location.pathname);
			const target = event.target instanceof Element && event.target.closest("button");
			if (kind && target && target === this.site.workspaceAction("翻译器", "全部停止")) this.setRetry(kind, false);
		};
		setRetry(kind, enabled) {
			localStorage.setItem(this.retryKey(kind), String(enabled));
			this.attempts = 0;
			this.nextRetry = Date.now() + 1e3;
			this.sync();
		}
		retryKey(kind) {
			return `ntr-toolbox:auto-retry:${kind}`;
		}
		retry() {
			const kind = workspaceKind(location.pathname);
			if (!kind || !this.host?.isConnected || localStorage.getItem(this.retryKey(kind)) !== "true" || Date.now() < this.nextRetry) return;
			const retry = this.site.workspaceAction("任务队列", "重试失败");
			if (!retry || retry.disabled || this.translating) return;
			this.nextRetry = Date.now() + Math.min(6e4, 2e3 * 2 ** this.attempts);
			this.attempts++;
			retry.click();
			if (this.attempts >= 99) this.setRetry(kind, false);
		}
		syncSummary() {
			const title = this.site.workspaceTitle("任务队列");
			if (!title) {
				this.summary?.remove();
				return;
			}
			const counts = this.site.taskCounts();
			this.translating = counts.active > 0;
			if (!this.summary) {
				this.summary = document.createElement("div");
				this.summary.dataset.ntrRoot = "summary";
				this.summary.setAttribute("role", "status");
				this.summary.className = "text-muted tabular-nums";
				for (const [label, color] of [
					["已完成", "text-success"],
					["翻译中", "text-info"],
					["失败", "text-error"],
					["总共", "text-default"]
				]) {
					const item = document.createElement("span");
					const value = document.createElement("b");
					value.className = color;
					item.append(label, value);
					this.summary.append(item);
				}
				const progress = document.createElement("div");
				progress.setAttribute("aria-hidden", "true");
				for (const color of [
					"bg-success",
					"bg-info",
					"bg-error"
				]) {
					const segment = document.createElement("i");
					segment.className = color;
					progress.append(segment);
				}
				this.summary.append(progress);
			}
			const values = [
				counts.done,
				counts.active,
				counts.failed,
				counts.total
			];
			const progress = this.summary.lastElementChild;
			progress.hidden = !counts.total;
			progress.toggleAttribute("data-active", this.translating);
			progress.querySelectorAll("i").forEach((segment, i) => {
				segment.style.width = (values[i] ?? 0) * 100 / (counts.total || 1) + "%";
			});
			this.summary.querySelectorAll("b").forEach((node, i) => {
				const value = String(values[i]);
				if (node.textContent !== value) node.textContent = value;
			});
			if (title.nextElementSibling !== this.summary) title.after(this.summary);
		}
		sync(refreshCounts = true) {
			if (location.href !== this.route) {
				this.controller.abort();
				this.controller = new AbortController();
				this.host?.remove();
				this.host = void 0;
				this.summary?.remove();
				this.route = location.href;
				this.attempts = 0;
				this.nextRetry = Date.now() + 1e3;
			}
			const kind = workspaceKind(location.pathname);
			if (kind && (refreshCounts || !this.summary?.isConnected)) this.syncSummary();
			const anchor = this.site.toolboxAnchor();
			if (!anchor?.parentElement) {
				this.host?.remove();
				return;
			}
			if (kind) {
				const enabled = localStorage.getItem(this.retryKey(kind)) === "true";
				if (!this.host) {
					this.host = button("", () => {
						if (location.href === this.route && workspaceKind(location.pathname) === kind) this.setRetry(kind, localStorage.getItem(this.retryKey(kind)) !== "true");
					});
					this.host.setAttribute("role", "switch");
					this.host.setAttribute("aria-label", "自动重试");
				}
				this.host.className = anchor.className;
				this.host.dataset.ntrRoot = "retry";
				this.host.setAttribute("aria-checked", String(enabled));
				const label = `↻ 自动重试 ${enabled ? "开" : "关"}`;
				if (this.host.textContent !== label) this.host.textContent = label;
			} else if (!this.host) {
				const page = pageKind(location.pathname);
				if (!(page in scopes)) return;
				this.host = this.queueRow(page);
			}
			if (this.host.nextElementSibling !== anchor || this.host.parentElement !== anchor.parentElement) anchor.before(this.host);
		}
		queueRow(page) {
			const row = document.createElement("div");
			row.dataset.ntrRoot = "queue";
			const controls = document.createElement("div");
			controls.dataset.ntrQueueControls = "";
			const scope = scopes[page];
			if (scope) {
				const label = document.createElement("strong");
				label.textContent = scope;
				controls.append(label);
			}
			const group = document.createElement("div");
			group.setAttribute("role", "group");
			group.setAttribute("aria-label", "翻譯模式");
			const saved = localStorage.getItem(modeKey);
			let mode = saved === "expire" || saved === "all" ? saved : "normal";
			for (const value of Object.keys(modes)) {
				const option = button(modes[value], () => {
					mode = value;
					localStorage.setItem(modeKey, value);
					for (const sibling of group.children) sibling.setAttribute("aria-pressed", String(sibling === option));
				});
				option.setAttribute("aria-pressed", String(mode === value));
				group.append(option);
			}
			controls.append(group);
			let useBrowserCrawler = false;
			if (page === "novels" || page === "favorite-web") {
				useBrowserCrawler = localStorage.getItem(crawlerKey) === "true";
				const crawler = button("瀏覽器爬蟲", () => {
					useBrowserCrawler = !useBrowserCrawler;
					localStorage.setItem(crawlerKey, String(useBrowserCrawler));
					crawler.setAttribute("aria-pressed", String(useBrowserCrawler));
				});
				crawler.dataset.ntrBrowserCrawler = "";
				crawler.setAttribute("aria-pressed", String(useBrowserCrawler));
				controls.append(crawler);
			}
			const status = document.createElement("span");
			status.setAttribute("role", "status");
			const actions = document.createElement("div");
			const route = this.route;
			const signal = this.controller.signal;
			const submit = async (kind) => {
				if (signal.aborted || route !== location.href || row.hasAttribute("aria-busy")) return;
				row.setAttribute("aria-busy", "true");
				row.querySelectorAll("button").forEach((b) => b.disabled = true);
				status.textContent = "排隊中…";
				try {
					const result = await this.queue.queue(kind, mode, signal, useBrowserCrawler);
					if (!signal.aborted) status.textContent = result.message;
				} catch (error) {
					if (!signal.aborted) status.textContent = errorMessage(error);
				} finally {
					row.removeAttribute("aria-busy");
					row.querySelectorAll("button").forEach((b) => b.disabled = false);
				}
			};
			actions.append(button("排隊 GPT", () => void submit("gpt")), button("排隊 Sakura", () => void submit("sakura")));
			controls.append(actions);
			row.append(controls, status);
			return row;
		}
	};
	_css("[data-ntr-root=retry][aria-checked=true],[data-ntr-root=queue] button[aria-pressed=true]:not([data-ntr-browser-crawler]){color:var(--ui-primary,#16845c);background-color:color-mix(in srgb, var(--ui-primary,#16845c) 14%, transparent)}[data-ntr-root=queue]{min-inline-size:0;max-inline-size:100%;color:var(--ui-text,inherit);font:inherit;margin-block:1rem .5rem;font-size:.875rem}[data-ntr-queue-controls]{flex-wrap:nowrap;align-items:center;gap:.375rem;padding:.125rem;display:flex;overflow-x:auto}[data-ntr-queue-controls]>div{flex:none;gap:.25rem;display:flex}[data-ntr-root=queue] strong{white-space:nowrap;flex:none;font-weight:500}[data-ntr-root=queue] button{background:var(--ui-bg-elevated,#8080801f);min-block-size:2rem;min-inline-size:2.5rem;color:inherit;font:inherit;white-space:nowrap;cursor:pointer;border:0;border-radius:.375rem;flex:none;padding:.25rem clamp(.35rem,1.5vw,.625rem);line-height:1.25}[data-ntr-root=queue] button:enabled:hover{box-shadow:inset 0 0 0 1px}[data-ntr-root=queue] [data-ntr-browser-crawler][aria-pressed=true]{color:var(--ui-warning,#f0a020);background-color:color-mix(in oklab, currentColor 10%, transparent);box-shadow:inset 0 0 0 1px color-mix(in oklab, currentColor 25%, transparent)}[data-ntr-root=queue] [data-ntr-browser-crawler][aria-pressed=true]:enabled:hover{background-color:color-mix(in oklab, currentColor 15%, transparent)}[data-ntr-root=queue] button:disabled{opacity:.55;cursor:wait}[data-ntr-root=queue] [role=status]:not(:empty){overflow-wrap:anywhere;color:var(--ui-text-muted,inherit);margin-block-start:.375rem;display:block}[data-ntr-root] button:focus-visible,button[data-ntr-root]:focus-visible{outline:2px solid var(--ui-primary,currentColor);outline-offset:2px}[data-ntr-root=summary]{flex-wrap:wrap;row-gap:.25rem;margin-inline-end:auto;font-size:.8125rem;line-height:1.25rem;display:flex}[data-ntr-root=summary] span{white-space:nowrap}[data-ntr-root=summary] span+span{margin-inline-start:.875rem}[data-ntr-root=summary] b{margin-inline-start:.3em;font-weight:600}@media (max-width:768px){[data-ntr-root=summary]{flex-basis:100%;order:1}}[data-ntr-root=summary]>div:not([hidden]){background:var(--color-divider,#80808033);border-radius:2px;flex-basis:100%;height:4px;display:flex;position:relative;overflow:hidden}@media (prefers-reduced-motion:no-preference){[data-ntr-root=summary] i{transition:width .25s}[data-ntr-root=summary] [data-active]:after{content:\"\";background:linear-gradient(90deg,#0000,#ffffffa6,#0000);animation:1.6s linear infinite ntr-queue-flow;position:absolute;inset:0}}@keyframes ntr-queue-flow{0%{transform:translate(-100%)}to{transform:translate(100%)}}");
	var runtime = window;
	if (allowedHost(location.hostname) && !runtime._NTRToolBoxInstance) {
		const site = new SiteAdapter();
		const app = new ToolboxApp(site, new QueueService(new ApiService(new AuthService(localStorage)), new WorkspaceService(localStorage), site));
		app.start();
		runtime._NTRToolBoxInstance = true;
		runtime._NoveliaToolBoxApp = app;
	}
})();
