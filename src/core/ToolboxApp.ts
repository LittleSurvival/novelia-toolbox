import { QueueService } from '../services/QueueService';
import { SiteAdapter } from '../services/SiteAdapter';
import { pageKind, workspaceKind } from '../util/routes';
import type { TranslateMode } from '../types/TranslateMode';
import type { TranslatorKind } from '../types/TranslatorKind';
import { errorMessage } from '../util/async';

const modeKey = 'ntr-toolbox:mode';
const crawlerKey = 'ntr-toolbox:browser-crawler';
const modes = { normal: '常規', expire: '過期', all: '重翻' };
const scopes = {
    novels: '本頁小說',
    wenkus: '本頁文庫・全卷',
    wenku: '本文庫・全卷',
    'favorite-web': '',
    'favorite-wenku': '此收藏夾・全部符合篩選的文庫全卷',
};
function button(label: string, click: () => void) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.addEventListener('click', click);
    return element;
}

export class ToolboxApp {
    private host?: HTMLElement;
    private route = '';
    private controller = new AbortController();
    private timer?: ReturnType<typeof setInterval>;
    private observer = new MutationObserver(() => this.sync());
    private attempts = 0;
    private nextRetry = 0;

    constructor(
        private readonly site: SiteAdapter,
        private readonly queue: QueueService,
    ) {}

    start() {
        this.sync();
        this.observer.observe(document.body, { childList: true, subtree: true });
        document.addEventListener('click', this.onStop, true);
        this.timer = setInterval(() => {
            this.sync();
            this.retry();
        }, 500);
    }

    dispose() {
        clearInterval(this.timer);
        this.observer.disconnect();
        document.removeEventListener('click', this.onStop, true);
        this.controller.abort();
        this.host?.remove();
    }

    private onStop = (event: MouseEvent) => {
        const kind = workspaceKind(location.pathname);
        const target = event.target instanceof Element && event.target.closest('button');
        if (kind && target && target === this.site.workspaceAction('翻译器', '全部停止'))
            this.setRetry(kind, false);
    };

    private setRetry(kind: TranslatorKind, enabled: boolean) {
        localStorage.setItem(this.retryKey(kind), String(enabled));
        this.attempts = 0;
        this.nextRetry = Date.now() + 1000;
        this.sync();
    }

    private retryKey(kind: TranslatorKind) {
        return `ntr-toolbox:auto-retry:${kind}`;
    }

    private retry() {
        const kind = workspaceKind(location.pathname);
        if (
            !kind ||
            !this.host?.isConnected ||
            localStorage.getItem(this.retryKey(kind)) !== 'true' ||
            Date.now() < this.nextRetry
        )
            return;
        const retry = this.site.workspaceAction('任务队列', '重试失败');
        if (!retry || retry.disabled || this.site.pipelineTranslating()) return;
        this.nextRetry = Date.now() + Math.min(60000, 2000 * 2 ** this.attempts);
        this.attempts++;
        retry.click();
        if (this.attempts >= 99) this.setRetry(kind, false);
    }

    private sync() {
        if (location.href !== this.route) {
            this.controller.abort();
            this.controller = new AbortController();
            this.host?.remove();
            this.host = undefined;
            this.route = location.href;
            this.attempts = 0;
            this.nextRetry = Date.now() + 1000;
        }
        const anchor = this.site.toolboxAnchor();
        if (!anchor?.parentElement) {
            this.host?.remove();
            return;
        }
        const kind = workspaceKind(location.pathname);
        if (kind) {
            const enabled = localStorage.getItem(this.retryKey(kind)) === 'true';
            if (!this.host) {
                this.host = button('', () => {
                    if (
                        location.href === this.route &&
                        workspaceKind(location.pathname) === kind
                    )
                        this.setRetry(
                            kind,
                            localStorage.getItem(this.retryKey(kind)) !== 'true',
                        );
                });
                this.host.setAttribute('role', 'switch');
                this.host.setAttribute('aria-label', '自动重试');
            }
            this.host.className = anchor.className;
            this.host.dataset.ntrRoot = 'retry';
            this.host.setAttribute('aria-checked', String(enabled));
            const label = `↻ 自动重试 ${enabled ? '开' : '关'}`;
            if (this.host.textContent !== label) this.host.textContent = label;
        } else if (!this.host) {
            const page = pageKind(location.pathname);
            if (!(page in scopes)) return;
            this.host = this.queueRow(page as keyof typeof scopes);
        }
        if (
            this.host.nextElementSibling !== anchor ||
            this.host.parentElement !== anchor.parentElement
        )
            anchor.before(this.host);
    }

    private queueRow(page: keyof typeof scopes) {
        const row = document.createElement('div');
        row.dataset.ntrRoot = 'queue';
        const controls = document.createElement('div');
        controls.dataset.ntrQueueControls = '';
        const scope = scopes[page];
        if (scope) {
            const label = document.createElement('strong');
            label.textContent = scope;
            controls.append(label);
        }
        const group = document.createElement('div');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', '翻譯模式');
        const saved = localStorage.getItem(modeKey);
        let mode: TranslateMode =
            saved === 'expire' || saved === 'all' ? saved : 'normal';
        for (const value of Object.keys(modes) as TranslateMode[]) {
            const option = button(modes[value], () => {
                mode = value;
                localStorage.setItem(modeKey, value);
                for (const sibling of group.children)
                    sibling.setAttribute('aria-pressed', String(sibling === option));
            });
            option.setAttribute('aria-pressed', String(mode === value));
            group.append(option);
        }
        controls.append(group);
        let useBrowserCrawler = false;
        if (page === 'novels' || page === 'favorite-web') {
            useBrowserCrawler = localStorage.getItem(crawlerKey) === 'true';
            const crawler = button('瀏覽器爬蟲', () => {
                useBrowserCrawler = !useBrowserCrawler;
                localStorage.setItem(crawlerKey, String(useBrowserCrawler));
                crawler.setAttribute('aria-pressed', String(useBrowserCrawler));
            });
            crawler.dataset.ntrBrowserCrawler = '';
            crawler.setAttribute('aria-pressed', String(useBrowserCrawler));
            controls.append(crawler);
        }
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        const actions = document.createElement('div');
        const route = this.route;
        const signal = this.controller.signal;
        const submit = async (kind: TranslatorKind) => {
            if (
                signal.aborted ||
                route !== location.href ||
                row.hasAttribute('aria-busy')
            )
                return;
            row.setAttribute('aria-busy', 'true');
            row.querySelectorAll('button').forEach((b) => (b.disabled = true));
            status.textContent = '排隊中…';
            try {
                const result = await this.queue.queue(
                    kind,
                    mode,
                    signal,
                    useBrowserCrawler,
                );
                if (!signal.aborted) status.textContent = result.message;
            } catch (error) {
                if (!signal.aborted) status.textContent = errorMessage(error);
            } finally {
                row.removeAttribute('aria-busy');
                row.querySelectorAll('button').forEach((b) => (b.disabled = false));
            }
        };
        actions.append(
            button('排隊 GPT', () => void submit('gpt')),
            button('排隊 Sakura', () => void submit('sakura')),
        );
        controls.append(actions);
        row.append(controls, status);
        return row;
    }
}
