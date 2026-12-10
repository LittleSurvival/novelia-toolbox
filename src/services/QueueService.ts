import type { TranslatorKind } from '../types/TranslatorKind';
import type { TranslateMode } from '../types/TranslateMode';
import type { RunResult } from '../interfaces/RunResult';
import type { WorkspaceJob } from '../interfaces/WorkspaceJob';
import { ApiService } from './ApiService';
import { HttpError } from './HttpError';
import { WorkspaceService } from './WorkspaceService';
import { SiteAdapter } from './SiteAdapter';
import { pageKind, favoriteId } from '../util/routes';
import { apiPage, volumeIds, favoredWenkuIds } from '../util/apiData';
import { isRecord } from '../util/record';
import { webTask, wenkuTask } from '../util/taskLinks';
import { jobBookCount } from '../util/taskResults';
import { errorMessage } from '../util/async';

export class QueueService {
    constructor(
        private readonly api: ApiService,
        private readonly workspace: WorkspaceService,
        private readonly site: SiteAdapter,
    ) {}

    async queue(
        kind: TranslatorKind,
        mode: TranslateMode,
        signal: AbortSignal,
        useBrowserCrawler = false,
    ): Promise<RunResult> {
        signal.throwIfAborted();
        const route = new URL(location.href);
        const page = pageKind(route.pathname);
        const failures: string[] = [];
        const jobs: WorkspaceJob[] = [];
        let books: Map<string, string>;
        switch (page) {
            case 'wenku': {
                const id = route.pathname.split('/')[2]!;
                books = new Map([[id, id]]);
                break;
            }
            case 'wenkus':
            case 'novels':
                books = this.site.visibleBooks();
                if (!books.size) throw new Error('本頁沒有可排隊的小說');
                break;
            case 'favorite-web':
            case 'favorite-wenku':
                books = await this.favorites(route, page === 'favorite-web', signal);
                break;
            default:
                throw new Error('目前頁面不支援批次排隊');
        }
        const web = page === 'novels' || page === 'favorite-web';
        for (const [id, title] of books) {
            signal.throwIfAborted();
            if (web) {
                jobs.push({
                    task: webTask(id, 0, 65535, mode, useBrowserCrawler),
                    description: title,
                });
                continue;
            }
            try {
                const detail = await this.api.getJson(
                    `/api/wenku/${encodeURIComponent(id)}`,
                    signal,
                );
                for (const volume of volumeIds(detail)) {
                    jobs.push({ task: wenkuTask(id, volume, mode), description: volume });
                }
            } catch (error) {
                signal.throwIfAborted();
                if (error instanceof HttpError && [401, 403].includes(error.status))
                    throw error;
                failures.push(`${id}：${errorMessage(error)}`);
            }
        }
        signal.throwIfAborted();
        if (location.href !== route.href) throw new Error('頁面已切換');
        const added = jobs.length ? await this.workspace.addJobs(kind, jobs, signal) : [];
        const skipped = jobs.length - added.length;
        const count = jobBookCount(added);
        const details = failures.length
            ? `；${failures.length} 本文庫讀取失敗：${failures.slice(0, 3).join('；')}`
            : '';
        return {
            status: failures.length ? (jobs.length ? 'partial' : 'failed') : 'success',
            message: `新增 ${added.length} 個任務／${count} 本小說，跳過 ${skipped} 個已排任務${details}`,
            books: count,
            added: added.length,
            skipped,
        };
    }

    private async favorites(route: URL, web: boolean, signal: AbortSignal) {
        const id = encodeURIComponent(favoriteId(route));
        const size = web ? 30 : 24;
        const books = new Map<string, string>();
        for (let page = 0; ; page++) {
            const params = web
                ? this.site.favoriteWebQuery(route.search, page, size)
                : this.site.favoriteWenkuQuery(route.search, page, size);
            const data = apiPage(
                await this.api.getJson(
                    `/api/user/favored-${web ? 'web' : 'wenku'}/${id}?${params}`,
                    signal,
                ),
            );
            const before = books.size;
            if (web) {
                for (const item of data.items) {
                    if (
                        !isRecord(item) ||
                        typeof item.providerId !== 'string' ||
                        typeof item.novelId !== 'string'
                    )
                        throw new Error('收藏小說回應缺少識別碼');
                    books.set(
                        `/${item.providerId}/${item.novelId}`,
                        String(item.titleZh || item.titleJp || item.novelId),
                    );
                }
            } else {
                for (const book of favoredWenkuIds(data.items)) books.set(book, book);
            }
            if (
                data.pageNumber !== undefined
                    ? page + 1 >= data.pageNumber
                    : data.items.length < size
            )
                return books;
            if (data.pageNumber === undefined && before === books.size)
                throw new Error('收藏 API 重複回傳同一頁，已停止擷取');
        }
    }
}
