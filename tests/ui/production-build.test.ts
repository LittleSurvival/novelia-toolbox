import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import { build } from 'vite';
import type { RuntimeWindow } from '../../src/types/RuntimeWindow';

let script: string;
const runtime = window as RuntimeWindow;
beforeAll(async () => {
    const result = await build({
        configFile: 'vite.config.ts',
        logLevel: 'silent',
        build: { write: false },
    });
    const bundles = Array.isArray(result) ? result : [result];
    const chunk = bundles
        .flatMap((b) => ('output' in b ? b.output : []))
        .find((o) => o.type === 'chunk' && o.fileName.endsWith('.user.js'));
    if (chunk?.type !== 'chunk') throw new Error('Missing production userscript');
    script = chunk.code;
});
afterEach(() => {
    runtime._NoveliaToolBoxApp?.dispose();
    delete runtime._NoveliaToolBoxApp;
    delete runtime._NTRToolBoxInstance;
});
function open(path: string, html: string) {
    history.replaceState(null, '', path);
    document.body.innerHTML = html;
    window.eval(script);
}
const row = () => document.querySelector<HTMLElement>('[data-ntr-root="queue"]');
const queueButton = (label: string) =>
    [...(row()?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === label,
    );
const toggle = () => document.querySelector<HTMLButtonElement>('[role="switch"]');
const jobs = (kind: string) =>
    JSON.parse(localStorage.getItem('workspace-' + kind) ?? '{"jobs":[]}').jobs as {
        task: string;
    }[];
const workers =
    '<main><div><h2>翻译器</h2><div><button aria-label="全部停止">停</button><button aria-label="添加" class="native-xs">添加</button></div></div><div><h2>任务队列</h2><div><button aria-label="重试失败"></button></div></div><div class="task-card"><span class="text-info">处理中</span></div></main>';

it.each(['gpt', 'sakura'])(
    'counts %s tasks once across progress changes and removal',
    async (kind) => {
        vi.useFakeTimers();
        open(
            '/workspace/' + kind + '-pipeline',
            workers.replace(
                '</main>',
                `
        <div class="task-card"><span class="text-success">已完成</span></div>
        <div class="task-card"><span class="text-success">已完成</span>
            <div role="progressbar" aria-valuetext="处理中 0 章，失败 2 章"></div>
        </div>
        <div class="task-card">等待中</div></main>`,
            ),
        );
        const summary = () =>
            document.querySelector('[data-ntr-root="summary"]')?.textContent;
        expect(summary()).toBe('已完成1翻译中1失败1总共4');
        const progress = document.querySelector<HTMLElement>(
            '[data-ntr-root="summary"] [data-active]',
        )!;
        expect([...progress.querySelectorAll('i')].map((i) => i.style.width)).toEqual([
            '25%',
            '25%',
            '25%',
        ]);
        const bar = document.querySelector('[role="progressbar"]')!;
        bar.setAttribute('aria-valuetext', '处理中 1 章，失败 2 章');
        await vi.advanceTimersByTimeAsync(500);
        expect(summary()).toBe('已完成1翻译中2失败0总共4');
        document.querySelectorAll('.task-card').forEach((card) => card.remove());
        await vi.advanceTimersByTimeAsync(500);
        expect(summary()).toBe('已完成0翻译中0失败0总共0');
        expect(progress.hidden).toBe(true);
        expect(progress.hasAttribute('data-active')).toBe(false);
        history.replaceState(null, '', '/');
        await vi.advanceTimersByTimeAsync(500);
        expect(summary()).toBeUndefined();
    },
);

it('places a native-sized persistent switch before Add and obeys Stop All, activity and backoff', async () => {
    vi.useFakeTimers();
    open('/workspace/gpt-pipeline', workers);
    const retry = vi.fn();
    document.querySelector('[aria-label="重试失败"]')!.addEventListener('click', retry);
    expect(toggle()?.previousElementSibling?.getAttribute('aria-label')).toBe('全部停止');
    expect(toggle()?.nextElementSibling?.getAttribute('aria-label')).toBe('添加');
    expect(toggle()?.className).toBe('native-xs');
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    toggle()!.click();
    await vi.advanceTimersByTimeAsync(1500);
    expect(retry).not.toHaveBeenCalled();
    document.querySelector('.task-card')!.remove();
    await vi.advanceTimersByTimeAsync(500);
    expect(retry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(retry).toHaveBeenCalledTimes(1);
    history.replaceState(null, '', '/workspace/sakura-pipeline');
    await vi.advanceTimersByTimeAsync(500);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    history.replaceState(null, '', '/workspace/gpt-pipeline');
    await vi.advanceTimersByTimeAsync(500);
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    document.querySelector<HTMLButtonElement>('[aria-label="全部停止"]')!.click();
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    document.querySelector('[aria-label="全部停止"]')!.remove();
    await vi.advanceTimersByTimeAsync(4000);
    expect(toggle()?.nextElementSibling?.getAttribute('aria-label')).toBe('添加');
    expect(retry).toHaveBeenCalledTimes(1);
});

it('queues only rendered page-two web results and keeps the row above loading and pagination', async () => {
    open(
        '/novel?page=2&query=x',
        '<main role="region" aria-label="网络小说列表"><nav aria-label="分页"></nav><div role="separator" class="mx-0"></div><div class="loading"></div><div class="divide-y"><a href="/novel/p/b">B</a><a href="/novel/p/c">C</a></div></main><aside><a href="/novel/p/wrong">aside</a></aside>',
    );
    expect(row()?.nextElementSibling?.tagName).toBe('NAV');
    const crawler = queueButton('瀏覽器爬蟲')!;
    expect(crawler.getAttribute('aria-pressed')).toBe('false');
    queueButton('過期')!.click();
    queueButton('排隊 GPT')!.click();
    await vi.waitFor(() => expect(jobs('gpt')).toHaveLength(2));
    expect(jobs('gpt').map((j) => j.task.split('?')[0])).toEqual(['web/p/b', 'web/p/c']);
    expect(jobs('gpt')[0]?.task).toContain('level=expire');
    expect(jobs('gpt').every((job) => job.task.includes('useBrowserCrawler=false'))).toBe(
        true,
    );
    crawler.click();
    expect(crawler.getAttribute('aria-pressed')).toBe('true');
    queueButton('排隊 GPT')!.click();
    await vi.waitFor(() => expect(jobs('gpt')).toHaveLength(4));
    expect(
        jobs('gpt')
            .slice(2)
            .every((job) => job.task.includes('useBrowserCrawler=true')),
    ).toBe(true);
    queueButton('排隊 GPT')!.click();
    await vi.waitFor(() => expect(row()?.textContent).toContain('跳過 2'));
    history.pushState(null, '', '/novel/p/b');
    document.body.innerHTML = '<main><h1>B</h1></main>';
    await vi.waitFor(() => expect(document.querySelector('[data-ntr-root]')).toBeNull());
});

it('places Wenku actions between illustrations and glossary and queues every distinct Japanese volume', async () => {
    open(
        '/wenku/book',
        '<main><div id="gallery"></div><section><button>术语表 (0)</button></section></main>',
    );
    expect(row()?.previousElementSibling?.id).toBe('gallery');
    expect(row()?.nextElementSibling?.tagName).toBe('SECTION');
    expect(queueButton('瀏覽器爬蟲')).toBeUndefined();
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    volumeJp: [
                        { volumeId: '甲' },
                        { volumeId: '乙' },
                        { volumeId: '甲' },
                    ],
                    volumeZh: ['跳過'],
                }),
            ),
        ),
    );
    queueButton('排隊 Sakura')!.click();
    await vi.waitFor(() => expect(jobs('sakura')).toHaveLength(2));
    expect(jobs('gpt')).toHaveLength(0);
});

it('queues every filtered web favorite for Sakura using the selected crawler', async () => {
    open(
        '/favorite/web/custom?query=百合',
        '<div role="region" aria-label="网络小说收藏列表"><div role="separator" class="mx-0"></div></div>',
    );
    const controls = row()!.querySelector<HTMLElement>('[data-ntr-queue-controls]')!;
    expect(row()!.querySelector('strong')).toBeNull();
    expect(controls.querySelectorAll('button')).toHaveLength(6);
    expect(getComputedStyle(controls).flexWrap).toBe('nowrap');
    const pages: string[] = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: URL) => {
            expect(url.pathname).toBe('/api/user/favored-web/custom');
            expect(url.searchParams.get('query')).toBe('百合');
            const page = url.searchParams.get('page')!;
            pages.push(page);
            return new Response(
                JSON.stringify({
                    pageNumber: 2,
                    items: [{ providerId: 'p', novelId: page, titleZh: '小說' }],
                }),
            );
        }),
    );
    queueButton('瀏覽器爬蟲')!.click();
    queueButton('排隊 Sakura')!.click();
    await vi.waitFor(() => expect(jobs('sakura')).toHaveLength(2));
    expect(pages).toEqual(['0', '1']);
    expect(jobs('sakura').map((job) => job.task)).toEqual([
        expect.stringMatching(/^web\/p\/0\?.*useBrowserCrawler=true/),
        expect.stringMatching(/^web\/p\/1\?.*useBrowserCrawler=true/),
    ]);
    expect(jobs('gpt')).toHaveLength(0);
});

it('restores the crawler selection across reloads and web queue pages', () => {
    const novelList =
        '<main role="region" aria-label="网络小说列表"><nav aria-label="分页"></nav></main>';
    const favorites =
        '<main role="region" aria-label="网络小说收藏列表"><nav aria-label="分页"></nav></main>';
    const reopen = (path: string, html: string) => {
        runtime._NoveliaToolBoxApp?.dispose();
        delete runtime._NTRToolBoxInstance;
        open(path, html);
    };

    open('/novel', novelList);
    queueButton('瀏覽器爬蟲')!.click();
    reopen('/favorite/web/custom', favorites);
    const enabled = queueButton('瀏覽器爬蟲')!;
    expect(enabled.getAttribute('aria-pressed')).toBe('true');
    expect(enabled.hasAttribute('data-ntr-browser-crawler')).toBe(true);

    enabled.click();
    reopen('/novel', novelList);
    expect(queueButton('瀏覽器爬蟲')!.getAttribute('aria-pressed')).toBe('false');
});

it('queues all pages of the current Wenku folder once and preserves its selected sort', async () => {
    open(
        '/favorite/wenku/custom?selected=1&page=2',
        '<div role="region" aria-label="文库小说收藏列表"><div role="separator" class="mx-0"></div></div>',
    );
    const pages: string[] = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: URL) => {
            if (url.pathname.startsWith('/api/user/')) {
                expect(url.pathname).toBe('/api/user/favored-wenku/custom');
                expect(url.searchParams.get('sort')).toBe('create');
                const page = url.searchParams.get('page')!;
                pages.push(page);
                return new Response(
                    JSON.stringify({
                        pageNumber: 2,
                        items: page === '0' ? [{ id: 'a' }] : [{ id: 'a' }, { id: 'b' }],
                    }),
                );
            }
            return new Response(
                JSON.stringify({ volumeJp: [{ volumeId: '1' }, { volumeId: '2' }] }),
            );
        }),
    );
    queueButton('排隊 GPT')!.click();
    await vi.waitFor(() => expect(jobs('gpt')).toHaveLength(4));
    expect(pages).toEqual(['0', '1']);
});
