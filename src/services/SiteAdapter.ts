import { listQuery, favoriteSort } from '../util/listQuery';
import { parseRecord } from '../util/record';
import { pageKind } from '../util/routes';

const listLabels = {
    novels: '网络小说列表',
    wenkus: '文库小说列表',
    'favorite-web': '网络小说收藏列表',
    'favorite-wenku': '文库小说收藏列表',
};

export class SiteAdapter {
    private listRegion() {
        const page = pageKind(location.pathname);
        if (!(page in listLabels)) return null;
        return document.querySelector<HTMLElement>(
            `[role="region"][aria-label="${listLabels[page as keyof typeof listLabels]}"]`,
        );
    }

    workspaceAction(heading: string, action: string) {
        const title = [...document.querySelectorAll('main h2')].find(
            (node) => node.textContent?.trim() === heading,
        );
        return (
            title?.parentElement?.querySelector<HTMLButtonElement>(
                `button[aria-label="${action}"]`,
            ) ?? null
        );
    }

    toolboxAnchor(): Element | null {
        const page = pageKind(location.pathname);
        if (page === 'workspace') return this.workspaceAction('翻译器', '添加');
        if (page === 'wenku') {
            return (
                [...document.querySelectorAll('main section button')]
                    .find((button) =>
                        /^(术语表|術語表)/.test(button.textContent?.trim() ?? ''),
                    )
                    ?.closest('section') ?? null
            );
        }
        return (
            this.listRegion()?.querySelector(
                'nav[aria-label="分页"], [data-orientation="horizontal"].mx-0, [role="separator"].mx-0',
            ) ?? null
        );
    }

    visibleBooks() {
        const wenku = pageKind(location.pathname) === 'wenkus';
        const links = this.listRegion()?.querySelectorAll<HTMLAnchorElement>(
            wenku ? '.grid a[href^="/wenku/"]' : '.divide-y a[href^="/novel/"]',
        );
        const books = new Map<string, string>();
        for (const link of links ?? []) {
            const path = new URL(link.href).pathname;
            if (
                wenku
                    ? !/^\/wenku\/[^/]+$/.test(path)
                    : !/^\/novel\/[^/]+\/[^/]+$/.test(path)
            )
                continue;
            const id = path.slice(wenku ? '/wenku/'.length : '/novel'.length);
            books.set(id, link.textContent?.trim() || id);
        }
        return books;
    }

    pipelineTranslating() {
        return (
            !!document.querySelector('.task-card .task-progress-shimmer') ||
            [...document.querySelectorAll('.task-card .text-info')].some(
                (el) => el.textContent?.trim() === '处理中',
            ) ||
            [...document.querySelectorAll('.task-card [role="progressbar"]')].some((el) =>
                /处理中\s*[1-9]\d*\s*章/.test(el.getAttribute('aria-valuetext') ?? ''),
            )
        );
    }

    favoriteWebQuery(search: string, page: number, limit: number): URLSearchParams {
        const params = listQuery(search, page, limit);
        params.set('sort', favoriteSort(search, this.favoriteCreateTimeFirst()));
        return params;
    }

    favoriteWenkuQuery(search: string, page: number, limit: number): URLSearchParams {
        return new URLSearchParams({
            page: String(page),
            pageSize: String(limit),
            sort: favoriteSort(search, this.favoriteCreateTimeFirst(), 0),
        });
    }

    private favoriteCreateTimeFirst(): boolean {
        return (
            parseRecord(localStorage.getItem('setting'))?.favoriteCreateTimeFirst === true
        );
    }
}
