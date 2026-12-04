import { describe, it, expect, vi } from 'vitest';
import { AuthService } from '../../src/services/AuthService';
import { ApiService } from '../../src/services/ApiService';
import { WorkspaceService } from '../../src/services/WorkspaceService';
import { QueueService } from '../../src/services/QueueService';
import { SiteAdapter } from '../../src/services/SiteAdapter';
import { webTask } from '../../src/util/taskLinks';

const signal = () => new AbortController().signal;
const job = (id: string) => ({
    task: webTask(`/p/${id}`, 0, 10, 'normal'),
    description: id,
});
const fixture = (id: string) => ({
    providerId: 'p',
    novelId: id,
    titleJp: 'same title',
    total: 10,
    gpt: 0,
});

describe('authentication and workspace compatibility', () => {
    it('reads and follows web-kit session changes without resurrecting legacy sessions on logout', () => {
        const auth = new AuthService(localStorage);
        localStorage.setItem(
            'authInfo',
            JSON.stringify({ profile: { token: 'old-token' } }),
        );
        localStorage.setItem(
            'auth-v2',
            JSON.stringify({ token: 'stale-auth-v2-token', adminMode: false }),
        );
        expect(auth.getToken()).toBeNull();
        localStorage.setItem(
            'web-kit:session:v1',
            JSON.stringify({ token: 'new-token', adminMode: false }),
        );
        expect(auth.getToken()).toBe('new-token');
        localStorage.setItem(
            'web-kit:session:v1',
            JSON.stringify({ token: 'rotated-token' }),
        );
        expect(auth.getToken()).toBe('rotated-token');
        localStorage.removeItem('web-kit:session:v1');
        expect(auth.getToken()).toBeNull();
        localStorage.setItem('web-kit:session:v1', '{bad json');
        expect(auth.getToken()).toBeNull();
    });

    it('uses modern bearer credentials and does not retry unauthorized API calls', async () => {
        localStorage.setItem(
            'web-kit:session:v1',
            JSON.stringify({ token: 'fixture-token' }),
        );
        const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 401 }));
        vi.stubGlobal('fetch', fetcher);
        const api = new ApiService(new AuthService(localStorage));
        await expect(api.getJson('/api/user/favored', signal())).rejects.toThrow('401');
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0]?.[1].headers).toEqual({
            Authorization: 'Bearer fixture-token',
        });
    });

    it('bounds transient API failures to three attempts', async () => {
        vi.useFakeTimers();
        const fetcher = vi.fn().mockRejectedValue(new TypeError('network fixture'));
        vi.stubGlobal('fetch', fetcher);
        const api = new ApiService(new AuthService(localStorage));
        const rejection = expect(
            api.getJson('/api/wenku/fixture', signal()),
        ).rejects.toThrow('network fixture');
        await vi.runAllTimersAsync();
        await rejection;
        expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it('preserves unpersisted Sakura defaults and unknown workspace fields', async () => {
        const workspace = new WorkspaceService(localStorage);
        await workspace.addJobs('sakura', [job('one')], signal());
        expect(workspace.read('sakura').workers.map((worker) => worker.id)).toEqual([
            '共享',
            '本机',
            'AutoDL',
        ]);
        localStorage.setItem(
            'workspace-gpt',
            JSON.stringify({
                workers: [],
                jobs: [],
                uncompletedJobs: [],
                futureField: 'retained',
            }),
        );
        await workspace.addJobs('gpt', [job('one')], signal());
        expect(workspace.read('gpt').futureField).toBe('retained');
    });

    it('serializes competing updates and deduplicates each batch', async () => {
        const workspace = new WorkspaceService(localStorage);
        await Promise.all([
            workspace.addJobs('gpt', [job('a'), job('a')], signal()),
            workspace.addJobs('gpt', [job('b')], signal()),
        ]);
        expect(workspace.read('gpt').jobs).toHaveLength(2);
    });

    it('requeues finished entries and recognizes equivalent legacy queries', async () => {
        const workspace = new WorkspaceService(localStorage);
        localStorage.setItem(
            'workspace-gpt',
            JSON.stringify({
                workers: [],
                uncompletedJobs: [],
                jobs: [
                    { ...job('a'), finishAt: 123 },
                    {
                        task: 'web/p/b?level=normal&forceMetadata=false&startIndex=0&endIndex=10',
                        description: 'b',
                    },
                ],
            }),
        );
        const added = await workspace.addJobs('gpt', [job('a'), job('b')], signal());
        expect(added).toHaveLength(1);
        expect(workspace.read('gpt').jobs[0]?.finishAt).toBeUndefined();
        expect(workspace.read('gpt').jobs).toHaveLength(2);
    });
});

describe('queue API integration', () => {
    it('reads only distinct Wenku titles in the current result grid and reports partial failures', async () => {
        history.replaceState(null, '', '/wenku?page=2');
        document.body.innerHTML =
            '<div role="region" aria-label="文库小说列表"><div class="grid"><a href="/wenku/b"></a><a href="/wenku/c"></a><a href="/wenku/b"></a></div></div><aside><a href="/wenku/wrong"></a></aside>';
        const api = new ApiService(new AuthService(localStorage));
        const read = vi
            .spyOn(api, 'getJson')
            .mockResolvedValueOnce({ volumeJp: [{ volumeId: '2' }, { volumeId: '3' }] })
            .mockRejectedValueOnce(new Error('失敗'));
        const workspace = new WorkspaceService(localStorage);
        const result = await new QueueService(api, workspace, new SiteAdapter()).queue(
            'gpt',
            'expire',
            signal(),
        );
        expect(read.mock.calls.map(([url]) => url)).toEqual([
            '/api/wenku/b',
            '/api/wenku/c',
        ]);
        expect(result).toMatchObject({ status: 'partial', added: 2, books: 1 });
        expect(result.message).toContain('1 本文庫讀取失敗');
    });

    it('discards pending work when the user switches folders before the API returns', async () => {
        history.replaceState(null, '', '/favorite/web/a');
        const api = new ApiService(new AuthService(localStorage));
        vi.spyOn(api, 'getJson').mockImplementation(async () => {
            history.pushState(null, '', '/favorite/web/b');
            return { pageNumber: 1, items: [fixture('old')] };
        });
        const workspace = new WorkspaceService(localStorage);
        await expect(
            new QueueService(api, workspace, new SiteAdapter()).queue(
                'gpt',
                'normal',
                signal(),
            ),
        ).rejects.toThrow('頁面已切換');
        expect(workspace.read('gpt').jobs).toEqual([]);
    });

    it('continues favorite pagination using pageNumber even when pages are smaller than requested', async () => {
        history.replaceState(
            null,
            '',
            '/favorite/web/default?query=fixture&selected=8&selected=0&selected=0&selected=1&selected=1',
        );
        const api = new ApiService(new AuthService(localStorage));
        const request = vi.spyOn(api, 'getJson').mockImplementation(async (url) => {
            const params = new URL(url, location.origin).searchParams;
            return {
                pageNumber: 2,
                items: [fixture(params.get('page') === '0' ? 'a' : 'b')],
            };
        });
        const workspace = new WorkspaceService(localStorage);
        const result = await new QueueService(api, workspace, new SiteAdapter()).queue(
            'gpt',
            'normal',
            signal(),
        );
        expect(request).toHaveBeenCalledTimes(2);
        expect(result).toMatchObject({ added: 2, books: 2 });
        const first = new URL(request.mock.calls[0]![0], location.origin);
        expect(first.searchParams.get('query')).toBe('fixture');
        expect(first.searchParams.get('provider')).toBe('hameln');
        expect(first.searchParams.get('sort')).toBe('create');
    });

    it('queues GPT Wenku detail from its API without clicking Sakura controls', async () => {
        history.replaceState(null, '', '/wenku/book');
        const api = new ApiService(new AuthService(localStorage));
        vi.spyOn(api, 'getJson').mockResolvedValue({
            volumeJp: [{ volumeId: '卷?%/1.epub' }],
        });
        const workspace = new WorkspaceService(localStorage);
        await new QueueService(api, workspace, new SiteAdapter()).queue(
            'gpt',
            'normal',
            signal(),
        );
        expect(workspace.read('gpt').jobs[0]?.task).toContain(
            'wenku/book/%E5%8D%B7%3F%25%2F1.epub',
        );
        expect(workspace.read('sakura').jobs).toHaveLength(0);
    });
});
